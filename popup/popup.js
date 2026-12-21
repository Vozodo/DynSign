const REVIEW_URL = "https://addons.thunderbird.net/thunderbird/addon/dynsign/";

let state;

// Everything shown comes from the background, so popup and settings always agree
async function render() {
    state = await browser.runtime.sendMessage({ action: "getState" });

    const domains = state.organizations.filter(org => org.state === "pending").map(org => org.domain);
    document.getElementById("pending").hidden = domains.length === 0;
    document.getElementById("pendingText").textContent = `Signatures available from ${ domains.join(", ") }`;

    document.getElementById("lastError").hidden = !state.lastError;
    document.getElementById("lastErrorText").textContent = state.lastError || "";

    document.getElementById("reviewHint").hidden = !state.showReviewHint;

    renderAccounts(state.identities);
    renderTimes();
}

function renderAccounts(identities) {
    const list = document.getElementById("accounts");
    list.replaceChildren(...identities.map(identity => {
        const { icon, text } = describeAccount(identity);

        const item = document.createElement("li");
        item.className = `account account-${ icon }`;
        const managed = identity.source === "organization" && !identity.excluded;
        item.title = [
            identity.email,
            managed ? `${ text } · Managed by ${ identity.managedBy }` : text,
            identity.nextUpdate ? `Next update ${ timeUntil(identity.nextUpdate) }` : ""
        ].filter(Boolean).join("\n");

        const status = document.createElement("span");
        status.className = `icon icon-${ icon }`;
        status.setAttribute("role", "img");
        status.setAttribute("aria-label", text);

        const email = document.createElement("span");
        email.className = "account-email";
        email.textContent = identity.email;

        item.append(status, email);

        if (identity.source === "organization")
        {
            const lock = document.createElement("span");
            lock.className = "icon icon-lock";
            lock.setAttribute("role", "img");
            lock.setAttribute("aria-label", `Managed by ${ identity.managedBy }`);
            item.append(lock);
        }
        return item;
    }));
    list.hidden = identities.length === 0;
}

// Icon and explanation of an account's state
function describeAccount(identity) {
    if (identity.excluded) return { icon: "off", text: `Excluded by ${ identity.managedBy }` };
    if (!identity.enabled) return { icon: "off", text: "Turned off in the settings" };
    if (!identity.url) return { icon: "off", text: "No signature URL set" };
    if (identity.status?.ok === false) return { icon: "alert", text: identity.status.error };
    if (identity.status?.ok) return { icon: "check", text: "Signature up to date" };
    return { icon: "clock", text: "Not loaded yet" };
}

function renderTimes() {
    if (!state) return;
    const element = document.getElementById("lastUpdate");
    element.textContent = state.lastUpdate ? `Updated ${ timeAgo(state.lastUpdate) }` : "Not updated yet";
    element.title = state.lastUpdate ? `Last update: ${ new Date(state.lastUpdate).toLocaleString() }` : "";

}

function timeAgo(isoString) {
    const minutes = Math.floor((Date.now() - new Date(isoString)) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${ minutes } min ago`;
    if (minutes < 24 * 60) return `${ Math.floor(minutes / 60) } h ago`;
    return `on ${ new Date(isoString).toLocaleDateString() }`;
}

function timeUntil(time) {
    const minutes = Math.ceil((time - Date.now()) / 60000);
    if (minutes <= 1) return "in a moment";
    if (minutes < 60) return `in ${ minutes } min`;
    return `in ${ Math.round(minutes / 60) } h`;
}

document.addEventListener("DOMContentLoaded", render);

// Keep the relative times right while the popup stays open
setInterval(renderTimes, 20 * 1000);

// An automatic refresh can finish while the popup is open
browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.accountStatus || changes.lastUpdate || changes.lastRefreshError))
    {
        render();
    }
});

document.getElementById("settings").addEventListener("click", async () => {
    await browser.runtime.openOptionsPage();
    window.close();
});

document.getElementById("review").addEventListener("click", async () => {
    await browser.runtime.openOptionsPage();
    window.close();
});

document.getElementById("leaveReview").addEventListener("click", async () => {
    await browser.storage.local.set({ reviewHintDone: true });
    await browser.windows.openDefaultBrowser(REVIEW_URL);
    window.close();
});

document.getElementById("dismissReview").addEventListener("click", async () => {
    await browser.storage.local.set({ reviewHintDone: true });
    document.getElementById("reviewHint").hidden = true;
});

document.getElementById("refresh").addEventListener("click", async event => {
    const button = event.currentTarget;
    const text = button.textContent;
    button.disabled = true;
    button.textContent = "Refreshing…";
    try
    {
        const response = await browser.runtime.sendMessage({ action: "refreshSignature" });
        await render();
        // The details stay visible above, in the error box and the account list
        if (response.success) showStatus("Signatures updated!", "success");
        else if (!response.waiting) showStatus("Update failed, see above", "error");
    } catch (error)
    {
        showStatus("Error: " + error.message, "error");
    } finally
    {
        button.disabled = false;
        button.textContent = text;
    }
});

// Only the newest message counts: an older timer must not hide it.
// Errors stay a little longer, so they can be read.
let statusTimer;
function showStatus(msg, type = "info") {
    const statusEl = document.getElementById("status");
    statusEl.textContent = msg;

    statusEl.classList.remove("success", "error", "info");
    statusEl.classList.add(type);
    statusEl.style.display = "block";

    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
        statusEl.style.display = "none";
        statusEl.textContent = "";
    }, type === "error" ? 6000 : 3000);
}
