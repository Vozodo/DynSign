// DynSign only keeps the signature field of each identity up to date.
// Inserting it into messages is left entirely to Thunderbird.

const DEFAULT_INTERVAL = 15;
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

async function getIdentities() {
    const accounts = await browser.accounts.list();
    return accounts.flatMap(acc => acc.identities);
}

// Decides which settings apply to an identity: those of an approved organization,
// otherwise the ones entered by the user.
function resolveSettings(identity, organizations, { url, emailSettings = {} }) {
    const isSelected = emailSettings[identity.email] !== false;
    const organization = organizations[getMailDomain(identity.email)];

    if (organization?.state !== "policy" && organization?.state !== "approved")
    {
        return { url, enabled: isSelected, editable: true };
    }

    const { signatureUrl, exclude, composeHtml, locked } = organization.config;
    const excluded = exclude.includes(identity.email.toLowerCase());
    return {
        url: signatureUrl,
        composeHtml,
        managedBy: organization.domain,
        excluded,
        enabled: !excluded && (locked || isSelected),
        editable: !excluded && !locked
    };
}

async function updateSignature(identity, { url: urlTemplate, composeHtml }) {
    const url = buildUrl(urlTemplate, identity);
    debugLog("Loading signature from URL:", url);

    const response = await fetch(url);
    debugLog("HTTP status:", response.status);

    if (!response.ok) throw new Error(`HTTP error! status: ${ response.status }`);

    const details = { signature: await response.text(), signatureIsPlainText: false };
    if (composeHtml !== undefined) details.composeHtml = composeHtml;

    if (Object.keys(details).every(key => identity[key] === details[key]))
    {
        debugLog(`Signature for ${ identity.email } is already up to date`);
        return;
    }

    await browser.identities.update(identity.id, details);
    debugLog(`Signature for ${ identity.email } updated (Identity: ${ identity.id })`);
}

// Refresh all enabled identities. Only reports success if every one of them worked.
async function runRefresh(force) {
    const identities = await getIdentities();
    await updateOrgConfigs(identities, force);

    const organizations = await getOrganizations(identities);
    await updateBadge(organizations);
    await updateAlarm(organizations);

    const settings = await browser.storage.local.get(["url", "emailSettings"]);
    const targets = identities
        .map(identity => ({ identity, target: resolveSettings(identity, organizations, settings) }))
        .filter(({ target }) => target.enabled && target.url);

    if (!targets.length)
    {
        const pending = Object.values(organizations).filter(org => org.state === "pending");
        const error = pending.length
            ? `Waiting for your approval: ${ pending.map(org => org.domain).join(", ") }`
            : settings.url ? "No account selected" : "No URL configured";
        console.warn(error);
        return { success: false, error };
    }

    const errors = [];
    for (const { identity, target } of targets)
    {
        try
        {
            await updateSignature(identity, target);
        } catch (err)
        {
            // Keep the existing signature and continue with the next identity
            console.error("Error updating signature:", err, "Identity:", identity.id);
            errors.push(`${ identity.email }: ${ err.message }`);
        }
    }

    if (errors.length < targets.length)
    {
        await browser.storage.local.set({ lastUpdate: new Date().toISOString() });
    }

    return errors.length
        ? { success: false, error: errors.join("; ") }
        : { success: true };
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
    const { url, interval } = await browser.storage.local.get(["url", "interval"]);
    const intervals = Object.values(organizations)
        .filter(org => org.state === "policy" || org.state === "approved")
        .map(org => org.config.interval || DEFAULT_INTERVAL);
    if (url || !intervals.length) intervals.push(parseInt(interval) || DEFAULT_INTERVAL);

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
    const settings = await browser.storage.local.get(["url", "emailSettings"]);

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
