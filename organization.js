// Central configuration, published by an organization on its own mail domain.
// Nothing from it is applied until the user (or an administrator, via the
// "approvedDomains" policy) has approved the domain.

const ORG_RECHECK_MS = 24 * 60 * 60 * 1000;
const ORG_TIMEOUT_MS = 10000;

// Public mail providers never publish a configuration for their users
const PUBLIC_MAIL_DOMAINS = new Set([
    // Google
    "gmail.com", "googlemail.com",

    // Microsoft
    "outlook.com", "outlook.de", "outlook.at", "outlook.ch",
    "hotmail.com", "hotmail.de", "hotmail.at", "hotmail.ch", "hotmail.co.uk",
    "live.com", "live.de", "live.at", "live.ch", "msn.com",

    // Yahoo & AOL
    "yahoo.com", "yahoo.de", "yahoo.at", "yahoo.ch", "ymail.com", "rocketmail.com",
    "aol.com", "aol.de",

    // Apple
    "icloud.com", "me.com", "mac.com",

    // DACH & Provider (AT / DE / CH)
    "gmx.at", "gmx.de", "gmx.net", "gmx.ch", "gmx.com", "gmx.info",
    "web.de", "email.de",
    "t-online.de", "magenta.de",
    "freenet.de", "arcor.de", "vodafone.de", "kabelmail.de", "o2online.de",
    "mail.de", "posteo.de", "posteo.net", "mailbox.org",
    "aon.at", "a1.net", "chello.at", "utanet.at", "inode.at", "drei.at",
    "bluewin.ch", "sunrise.ch", "hispeed.ch", "swissonline.ch",

    // Privacy & International Providers
    "proton.me", "protonmail.com", "protonmail.ch", "pm.me",
    "tuta.com", "tuta.io", "tutanota.com", "tutanota.de",
    "zoho.com", "zohomail.eu",
    "fastmail.com", "fastmail.fm",
    "hey.com", "duck.com", "mail.com", "yandex.com", "yandex.ru",
    "libero.it", "virgilio.it", "orange.fr", "wanadoo.fr", "laposte.net"
]);


// Domain of an email address, or null if it cannot have a configuration
function getMailDomain(email) {
    const domain = (email || "").split("@").pop().trim().toLowerCase();
    if (!domain.includes(".") || /[\s/:?#@\\[\]]/.test(domain)) return null;
    return PUBLIC_MAIL_DOMAINS.has(domain) ? null : domain;
}

function getConfigUrls(domain) {
    return [
        `https://${ domain }/.well-known/dynsign.json`,
        `https://dynsign.${ domain }/dynsign.json`
    ];
}

// Text that ends up in the sender name. Characters that could fake an address are not allowed.
function checkNameText(value, maxLength) {
    return typeof value === "string" && value.trim() !== "" && value.length <= maxLength
        && !/[<>@"\\\u0000-\u001f\u007f]/.test(value);
}

// Returns only known, checked values. Throws with a readable message otherwise.
function validateConfig(data) {
    if (data?.version !== 1) throw new Error("\"version\" must be 1");

    let url;
    try
    {
        url = new URL(data.signatureUrl);
    } catch
    {
        throw new Error("\"signatureUrl\" is not a valid URL");
    }
    if (url.protocol !== "https:" || url.username || /[{}]|%7b/i.test(url.host))
    {
        throw new Error("\"signatureUrl\" must use https:// and a fixed host");
    }

    const { interval, exclude = [], composeHtml, locked = false } = data;
    if (interval !== undefined && !(Number.isInteger(interval) && interval >= 5 && interval <= 1440))
    {
        throw new Error("\"interval\" must be a whole number from 5 to 1440");
    }
    if (!Array.isArray(exclude) || exclude.some(email => typeof email !== "string"))
    {
        throw new Error("\"exclude\" must be a list of email addresses");
    }
    if (composeHtml !== undefined && typeof composeHtml !== "boolean")
    {
        throw new Error("\"composeHtml\" must be true or false");
    }
    if (typeof locked !== "boolean") throw new Error("\"locked\" must be true or false");

    return {
        signatureUrl: data.signatureUrl,
        interval,
        exclude: exclude.map(email => email.trim().toLowerCase()),
        composeHtml,
        locked
    };
}

// status: "found", "missing" (server says there is none), "invalid" or "unavailable"
async function fetchConfig(domain, source) {
    let response, text;
    try
    {
        response = await fetch(source, {
            credentials: "omit",
            cache: "no-cache",
            signal: AbortSignal.timeout(ORG_TIMEOUT_MS)
        });
        text = await response.text();
    } catch (err)
    {
        debugLog("No configuration from", source, err.message);
        return { source, status: "unavailable" };
    }

    if (response.status === 404 || response.status === 410) return { source, status: "missing" };
    if (!response.ok) return { source, status: "unavailable" };

    // Redirects are fine (e.g. to www.), but must not leave the domain or HTTPS
    const { protocol, hostname } = new URL(response.url);
    const base = new URL(`https://${ domain }`).hostname;
    if (protocol !== "https:" || (hostname !== base && !hostname.endsWith("." + base)))
    {
        return { source, status: "unavailable", answered: true };
    }

    let data;
    try
    {
        data = JSON.parse(text);
    } catch
    {
        // Many websites answer unknown paths with a normal HTML page
        const isHtml = text.trimStart().startsWith("<");
        return { source, status: "invalid", error: isHtml ? undefined : "The file is not valid JSON" };
    }

    try
    {
        return { source, status: "found", config: validateConfig(data) };
    } catch (err)
    {
        return { source, status: "invalid", error: err.message };
    }
}

async function lookupConfig(domain, previous) {
    const results = [];
    for (const source of getConfigUrls(domain))
    {
        const result = await fetchConfig(domain, source);
        if (result.status === "found")
        {
            return { config: result.config, source, checkedAt: Date.now() };
        }
        results.push(result);
    }

    const error = results.find(result => result.error)?.error;

    // Keep the last known configuration until its own source says it is gone
    if (previous?.config && results.find(r => r.source === previous.source)?.status !== "missing")
    {
        return { ...previous, error };
    }

    // If the domain did not answer at all we are probably offline: retry next time
    const answered = results[0].status !== "unavailable" || results[0].answered;
    return { checkedAt: answered ? Date.now() : 0, error };
}

// Without force, a domain that already has a configuration is only checked again
// when one of its accounts is due (dueDomains)
async function updateOrgConfigs(identities, force, dueDomains) {
    const { orgConfigs = {} } = await browser.storage.local.get("orgConfigs");
    const domains = new Set(identities.map(identity => getMailDomain(identity.email)).filter(Boolean));

    await Promise.all([...domains].map(async domain => {
        const previous = orgConfigs[domain];
        const isFresh = previous && !previous.config && !previous.error
            && Date.now() - previous.checkedAt < ORG_RECHECK_MS;
        const isWaiting = previous?.config && dueDomains && !dueDomains.has(domain);
        if (force || (!isFresh && !isWaiting)) orgConfigs[domain] = await lookupConfig(domain, previous);
    }));

    await browser.storage.local.set({ orgConfigs });
}

async function getPolicyDomains() {
    try
    {
        const { approvedDomains } = await browser.storage.managed.get("approvedDomains");
        return Array.isArray(approvedDomains) ? approvedDomains.map(d => String(d).toLowerCase()) : [];
    } catch
    {
        return []; // No policy installed
    }
}

// Everything known about the domains of the given identities.
// state: "policy", "approved", "pending", "declined" or "error"
async function getOrganizations(identities) {
    const { orgConfigs = {}, orgApprovals = {} } =
        await browser.storage.local.get(["orgConfigs", "orgApprovals"]);
    const policyDomains = await getPolicyDomains();
    const organizations = {};

    for (const domain of new Set(identities.map(identity => getMailDomain(identity.email))))
    {
        const { config, source, error } = orgConfigs[domain] || {};
        if (!config)
        {
            if (error) organizations[domain] = { domain, state: "error", error };
            continue;
        }

        // The approval covers one signature server. A new one has to be approved again.
        const signatureHost = new URL(config.signatureUrl).host;
        const approval = orgApprovals[domain];
        let state = "pending";
        if (policyDomains.includes(domain)) state = "policy";
        else if (approval?.approved === false) state = "declined";
        else if (approval?.approved && approval.signatureHost === signatureHost) state = "approved";

        organizations[domain] = { domain, state, config, source, signatureHost, error };
    }

    return organizations;
}

async function setOrgApproval(domain, approved, signatureHost) {
    const { orgApprovals = {} } = await browser.storage.local.get("orgApprovals");
    orgApprovals[domain] = { approved, signatureHost };
    await browser.storage.local.set({ orgApprovals });
}
