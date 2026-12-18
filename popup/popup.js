// Load the last timestamp when loading the popup
document.addEventListener("DOMContentLoaded", async () => {
    const result = await browser.storage.local.get("lastUpdate");
    if (result.lastUpdate)
    {
        document.getElementById("lastUpdate").textContent = formatDate(result.lastUpdate);
    }
});

const REVIEW_URL = "https://addons.thunderbird.net/thunderbird/addon/dynsign/";

// Point out organizations that are waiting for approval, or ask for a review
async function renderHints() {
    const { organizations, showReviewHint } = await browser.runtime.sendMessage({ action: "getState" });
    const domains = organizations.filter(org => org.state === "pending").map(org => org.domain);
    document.getElementById("pending").hidden = domains.length === 0;
    document.getElementById("pendingText").textContent = `Signatures available from ${ domains.join(", ") }`;
    document.getElementById("reviewHint").hidden = !showReviewHint;
}

document.addEventListener("DOMContentLoaded", renderHints);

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
        if (response.success)
        {
            showStatus("Signatures updated!", 'success');

            // show new timestamp and show
            const now = new Date().toISOString();
            await browser.storage.local.set({ lastUpdate: now });
            document.getElementById("lastUpdate").textContent = formatDate(now);
        } else
        {
            showStatus("Error: " + response.error, 'error');
        }
        await renderHints();
    } catch (error)
    {
        showStatus("Error: " + error.message, 'error');
    } finally
    {
        button.disabled = false;
        button.textContent = text;
    }
});

// Respond to changes in local storage
browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.lastUpdate)
    {
        const newValue = changes.lastUpdate.newValue;
        if (newValue)
        {
            document.getElementById("lastUpdate").textContent = formatDate(newValue);
        }
    }
});

// Format date
function formatDate(isoString) {
    const d = new Date(isoString);
    return d.toLocaleString();
}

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
