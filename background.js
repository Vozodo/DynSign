// DynSign only keeps the signature field of each identity up to date.
// Inserting it into messages is left entirely to Thunderbird.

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

async function updateSignature(identity, urlTemplate) {
    const url = buildUrl(urlTemplate, identity);
    debugLog("Loading signature from URL:", url);

    const response = await fetch(url);
    debugLog("HTTP status:", response.status);

    if (!response.ok) throw new Error(`HTTP error! status: ${ response.status }`);
    const signature = await response.text();

    if (identity.signature === signature && identity.signatureIsPlainText === false)
    {
        debugLog(`Signature for ${ identity.email } is already up to date`);
        return;
    }

    await browser.identities.update(identity.id, {
        signature,
        signatureIsPlainText: false
    });
    debugLog(`Signature for ${ identity.email } updated (Identity: ${ identity.id })`);
}

// Refresh all enabled identities. Only reports success if every one of them worked.
async function refreshSignatures() {
    const { url, emailSettings = {} } = await browser.storage.local.get(["url", "emailSettings"]);

    if (!url)
    {
        console.warn("No URL configured");
        return { success: false, error: "No URL configured" };
    }

    const accounts = await browser.accounts.list();
    const identities = accounts
        .flatMap(acc => acc.identities)
        .filter(identity => emailSettings[identity.email] !== false);

    const errors = [];
    for (const identity of identities)
    {
        try
        {
            await updateSignature(identity, url);
        } catch (err)
        {
            // Keep the existing signature and continue with the next identity
            console.error("Error updating signature:", err, "Identity:", identity.id);
            errors.push(`${ identity.email }: ${ err.message }`);
        }
    }

    if (errors.length < identities.length)
    {
        await browser.storage.local.set({ lastUpdate: new Date().toISOString() });
    }

    return errors.length
        ? { success: false, error: errors.join("; ") }
        : { success: true };
}

// Manual refresh via messages from popup/options
browser.runtime.onMessage.addListener((request) => {
    if (request.action === "refreshSignature")
    {
        return refreshSignatures().catch(err => ({ success: false, error: err.message }));
    }

    return Promise.resolve({ success: false, error: "Unknown action" });
});

// Automatic refresh via alarm
browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "refreshSignature")
    {
        refreshSignatures().catch(err => console.error("Error during automatic refresh:", err));
    }
});

async function initWithSettings() {
    // Cache of v1.2.1, no longer needed
    await browser.storage.local.remove("signatures");

    const { url, interval } = await browser.storage.local.get(["url", "interval"]);
    if (!url)
    {
        console.warn("No URL configured – initialization skipped");
        return;
    }

    browser.alarms.create("refreshSignature", { periodInMinutes: parseInt(interval) || 15 });
    await refreshSignatures();
}

// START!
initWithSettings().catch(err => console.error("Error during initialization:", err));

async function debugLog(...args) {
    const { debug } = await browser.storage.local.get("debug");
    if (debug)
    {
        console.log(...args);
    }
}
