// DynSign only keeps the signature field of each identity up to date.
// Inserting it into messages is left entirely to Thunderbird.

const DEFAULT_INTERVAL = 15;
// Prefilled on purpose: without any setup, users still get a simple signature
const DEFAULT_URL = "https://vozodo.it/mailsign.php?e={{email}}&n={{name}}&o={{organization}}";
const SIGNATURE_TIMEOUT_MS = 20 * 1000;
const NAME_HEADER = "X-DynSign-Name";
const REVIEW_HINT_DELAY_MS = 14 * 24 * 60 * 60 * 1000;

function buildUrl(urlTemplate, identity) {
    const values = {
        email: identity.email,
        name: identity.name,
        organization: identity.organization,
        version: browser.runtime.getManifest().version,
        date: Date.now(),
        lang: navigator.language
    };

    return urlTemplate.replace(/{{(\w+)}}/g, (placeholder, key) =>
        key in values ? encodeURIComponent(values[key] ?? "") : placeholder
    );
}

// Name sent by the signature server, or undefined. Throws if it is not usable.
function readNameHeader(response) {
    const value = response.headers.get(NAME_HEADER);
    if (value === null) return undefined;

    let name;
    try
    {
        name = decodeURIComponent(value).trim();
    } catch
    {
        throw new Error(`${ NAME_HEADER } is not percent-encoded`);
    }
    if (!checkNameText(name, 128)) throw new Error(`${ NAME_HEADER } is not a valid name`);
    return name;
}

async function getIdentities() {
    const accounts = await browser.accounts.list();
    return accounts.flatMap(acc => acc.identities);
}

// Decides which settings apply to an identity: those of an approved organization,
// otherwise the ones entered by the user.
// Order: approved organization, then the account's own URL, then the default URL
function resolveSettings(identity, organizations, { url, emailSettings = {}, identityUrls = {} }) {
    const isSelected = emailSettings[identity.email] !== false;
    const organization = organizations[getMailDomain(identity.email)];

    if (organization?.state !== "policy" && organization?.state !== "approved")
    {
        const ownUrl = identityUrls[identity.email];
        return {
            url: ownUrl || url,
            source: ownUrl ? "account" : "default",
            enabled: isSelected,
            editable: true
        };
    }

    const { signatureUrl, exclude, composeHtml, locked } = organization.config;
    const excluded = exclude.includes(identity.email.toLowerCase());
    return {
        url: signatureUrl,
        source: "organization",
        composeHtml,
        managedBy: organization.domain,
        excluded,
        enabled: !excluded && (locked || isSelected),
        editable: !excluded && !locked
    };
}

// Returns the name state to keep for the identity, or null if DynSign does not manage its name
async function updateSignature(identity, target, state) {
    const url = buildUrl(target.url, identity);
    debugLog("Loading signature from URL:", url);

    const response = await fetchSignature(url);
    debugLog("HTTP status:", response.status);

    const details = { signature: await readSignature(response), signatureIsPlainText: false };
    if (target.composeHtml !== undefined) details.composeHtml = target.composeHtml;

    // Only organizations may change the sender name. The server sends the complete name.
    let nameState = null;
    const headerName = target.managedBy ? readNameHeader(response) : undefined;
    if (headerName)
    {
        details.name = headerName;
        nameState = { original: state?.original ?? identity.name, applied: headerName };
    }

    if (Object.keys(details).every(key => identity[key] === details[key]))
    {
        debugLog(`Signature for ${ identity.email } is already up to date`);
        return nameState;
    }

    await browser.identities.update(identity.id, details);
    debugLog(`Signature for ${ identity.email } updated (Identity: ${ identity.id })`);
    return nameState;
}

// fetch() with a timeout and errors a user can understand
async function fetchSignature(url) {
    let response;
    try
    {
        response = await fetch(url, { signal: AbortSignal.timeout(SIGNATURE_TIMEOUT_MS) });
    } catch (err)
    {
        throw new Error(err.name === "TimeoutError"
            ? `No answer within ${ SIGNATURE_TIMEOUT_MS / 1000 } seconds`
            : "Server not reachable");
    }
    if (!response.ok) throw new Error(`Server answered with HTTP ${ response.status }`);
    return response;
}

// The signature text. A broken answer must never replace a working signature.
async function readSignature(response) {
    const type = (response.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (type && !type.startsWith("text/")) throw new Error(`Not a signature, the server sent ${ type }`);

    const signature = await response.text();
    if (!signature.trim()) throw new Error("The server sent an empty signature");
    return signature;
}

// Gives back the name an identity had before the organization set one,
// unless the user changed it in the meantime
async function restoreName(identity, state) {
    if (identity.name === state.applied && state.original !== identity.name)
    {
        await browser.identities.update(identity.id, { name: state.original });
        debugLog(`Name of ${ identity.email } restored`);
    }
}

// Refresh all enabled identities. Only reports success if every one of them worked.
async function runRefresh(force) {
    const identities = await getIdentities();
    await updateOrgConfigs(identities, force);

    const organizations = await getOrganizations(identities);
    await updateBadge(organizations);
    await updateAlarm(organizations);

    const settings = await browser.storage.local.get(["url", "emailSettings", "identityUrls", "nameState"]);
    const nameStates = settings.nameState || {};
    const targets = identities
        .map(identity => ({ identity, target: resolveSettings(identity, organizations, settings) }))
        .filter(({ target }) => target.enabled && target.url);

    const errors = [];
    const handled = new Set();
    for (const { identity, target } of targets)
    {
        try
        {
            const state = await updateSignature(identity, target, nameStates[identity.id]);
            if (state)
            {
                nameStates[identity.id] = state;
                handled.add(identity.id);
            }
        } catch (err)
        {
            // Keep the existing signature and name, and continue with the next identity
            console.error("Error updating signature:", err, "Identity:", identity.id);
            errors.push({ email: identity.email, message: err.message });
            handled.add(identity.id);
        }
    }

    // Names DynSign no longer manages: excluded, deselected, no longer approved or no header anymore
    for (const identity of identities)
    {
        const state = nameStates[identity.id];
        if (!state || handled.has(identity.id)) continue;
        try
        {
            await restoreName(identity, state);
            delete nameStates[identity.id];
        } catch (err)
        {
            console.error("Error restoring name:", err, "Identity:", identity.id);
        }
    }
    await browser.storage.local.set({ nameState: nameStates });

    if (!targets.length)
    {
        const pending = Object.values(organizations).filter(org => org.state === "pending");
        const error = pending.length
            ? `Waiting for your approval: ${ pending.map(org => org.domain).join(", ") }`
            : identities.some(identity => resolveSettings(identity, organizations, settings).url)
                ? "No account selected" : "No URL configured";
        console.warn(error);
        return { success: false, error };
    }

    if (errors.length < targets.length)
    {
        await browser.storage.local.set({ lastUpdate: new Date().toISOString() });
    }

    return errors.length
        ? { success: false, error: summarizeErrors(errors) }
        : { success: true };
}

// The same problem on many accounts is shown once
function summarizeErrors(errors) {
    const byMessage = new Map();
    for (const { email, message } of errors)
    {
        byMessage.set(message, [...(byMessage.get(message) || []), email]);
    }
    return [...byMessage].map(([message, emails]) => emails.length > 3
        ? `${ message } (${ emails.length } accounts)`
        : `${ message } (${ emails.join(", ") })`
    ).join("; ");
}

// One refresh at a time, so that two of them never overwrite each other's results
let refreshQueue = Promise.resolve();
function refreshSignatures({ force = false } = {}) {
    const run = refreshQueue.then(async () => {
        const result = await runRefresh(force);
        await browser.storage.local.set({ lastRefreshOk: result.success });
        return result;
    });
    refreshQueue = run.catch(() => { });
    return run;
}

// Show on the toolbar button that an organization is waiting for approval
async function updateBadge(organizations) {
    const isPending = Object.values(organizations).some(org => org.state === "pending");
    await browser.browserAction.setBadgeText({ text: isPending ? "!" : "" });
}

// There is one alarm for everything: the shortest interval in use wins
async function updateAlarm(organizations) {
    const { url, interval, identityUrls = {} } = await browser.storage.local.get(["url", "interval", "identityUrls"]);
    const intervals = Object.values(organizations)
        .filter(org => org.state === "policy" || org.state === "approved")
        .map(org => org.config.interval || DEFAULT_INTERVAL);
    if (url || Object.keys(identityUrls).length || !intervals.length) intervals.push(parseInt(interval) || DEFAULT_INTERVAL);

    const periodInMinutes = Math.min(...intervals);
    const alarm = await browser.alarms.get("refreshSignature");
    if (alarm?.periodInMinutes !== periodInMinutes)
    {
        browser.alarms.create("refreshSignature", { periodInMinutes });
    }
}

// Ask for a review once, after two weeks, and only while everything works.
// Never ask on managed installations, where the user did not choose DynSign.
async function shouldShowReviewHint(organizations) {
    const { installedAt, lastRefreshOk, reviewHintDone } =
        await browser.storage.local.get(["installedAt", "lastRefreshOk", "reviewHintDone"]);

    return !reviewHintDone && lastRefreshOk === true
        && Date.now() - installedAt >= REVIEW_HINT_DELAY_MS
        && !Object.values(organizations).some(org => org.state === "policy" || org.state === "pending");
}

// Current state for popup and options
async function getState() {
    const identities = await getIdentities();
    const organizations = await getOrganizations(identities);
    const settings = await browser.storage.local.get(["url", "emailSettings", "identityUrls"]);

    return {
        showReviewHint: await shouldShowReviewHint(organizations),
        organizations: Object.values(organizations),
        identities: identities.map(identity => ({
            name: identity.name,
            email: identity.email,
            ...resolveSettings(identity, organizations, settings)
        }))
    };
}

async function handleMessage(request) {
    switch (request.action)
    {
        case "refreshSignature":
            return refreshSignatures({ force: true });
        case "getState":
            return getState();
        case "setOrgApproval":
            await setOrgApproval(request.domain, request.approved, request.signatureHost);
            return refreshSignatures();
        case "settingsChanged":
            await updateAlarm(await getOrganizations(await getIdentities()));
            return { success: true };
        default:
            return { success: false, error: "Unknown action" };
    }
}

// Messages from popup/options
browser.runtime.onMessage.addListener(request =>
    handleMessage(request).catch(err => ({ success: false, error: err.message }))
);

// Automatic refresh via alarm
browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "refreshSignature")
    {
        refreshSignatures().catch(err => console.error("Error during automatic refresh:", err));
    }
});

// Only on a new installation: after an update, a missing URL means the user never saved one,
// and the signatures they entered themselves must stay.
browser.runtime.onInstalled.addListener(async ({ reason }) => {
    if (reason !== "install") return;
    const { url } = await browser.storage.local.get("url");
    if (url !== undefined) return;
    await browser.storage.local.set({ url: DEFAULT_URL });
    await refreshSignatures();
});

async function init() {
    // Cache of v1.2.1, no longer needed
    await browser.storage.local.remove("signatures");

    const { installedAt } = await browser.storage.local.get("installedAt");
    if (!installedAt) await browser.storage.local.set({ installedAt: Date.now() });

    await refreshSignatures();
}

// START!
init().catch(err => console.error("Error during initialization:", err));

async function debugLog(...args) {
    const { debug } = await browser.storage.local.get("debug");
    if (debug)
    {
        console.log(...args);
    }
}
