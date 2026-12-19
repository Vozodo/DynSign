// Default options on install
document.addEventListener("DOMContentLoaded", async () => {
    const defaults = {
        url: "https://vozodo.it/mailsign.php?e={{email}}&n={{name}}&o={{organization}}",
        interval: "15",
        debug: false
    };

    const settings = await browser.storage.local.get(defaults);

    document.getElementById("url").value = settings.url;
    document.getElementById("interval").value = settings.interval;
    document.getElementById("debug").checked = settings.debug;

    await renderState();
});


// set options on loading
document.addEventListener("DOMContentLoaded", async () => {
    try
    {
        const result = await browser.storage.local.get(["url", "interval"]);
        if (result.url)
        {
            document.getElementById("url").value = result.url;
        }
        if (result.interval)
        {
            document.getElementById("interval").value = result.interval;
        }
    } catch (e)
    {
        console.error("Error while loading Settings:", e);
    }
});

// save
document.getElementById("save").addEventListener("click", async event => {
    try
    {
        const saved = await whileBusy(event.currentTarget, "Saving…", saveSettings);
        if (saved) showStatus("Settings saved!", "success");
    } catch (e)
    {
        console.error("Error while saving:", e);
        showStatus("Error while saving", "error");
    }
});

// Returns false if the settings cannot be saved
async function saveSettings() {
    const url = document.getElementById("url").value.trim();
    const interval = document.getElementById("interval").value;
    const debug = document.getElementById("debug").checked;

    if (url && !isValidHttpUrl(url))
    {
        showStatus("Invalid URL. Please specify with http:// or https://", "error", document.querySelector(".url-row"));
        return false;
    }

    document.getElementById("url").value = url;
    await browser.storage.local.set({ url, interval, debug });
    await browser.runtime.sendMessage({ action: "settingsChanged" });
    return true;
}

// Saves first, so that what the user sees is what gets loaded
document.getElementById("refreshNow").addEventListener("click", async event => {
    try
    {
        const response = await whileBusy(event.currentTarget, "Updating…", async () =>
            await saveSettings() && browser.runtime.sendMessage({ action: "refreshSignature" }));
        if (!response) return;
        showRefreshResult(response);
        await renderState();
    } catch (err)
    {
        console.error("Error during instant refresh:", err);
        showStatus("Error during refresh", "error");
    }
});

// Test Button
document.getElementById("testUrl").addEventListener("click", event => {
    const button = event.currentTarget;
    whileBusy(button, "Testing…", () =>
        testSignatureUrl(document.getElementById("url").value.trim(), document.querySelector(".url-row")));
});

// Shows the result below anchor, the element next to the clicked button
async function testSignatureUrl(rawUrl, anchor) {
    if (!rawUrl)
    {
        showStatus("Please enter a URL first", "error", anchor);
        return;
    }

    // check if valid http/https
    if (!isValidHttpUrl(rawUrl))
    {
        showStatus("Invalid URL. Please specify with http:// or https://", "error", anchor);
        return;
    }

    try
    {
        // Replace every placeholder with dummy values, the same way background.js does
        const values = {
            email: "test@example.com",
            name: "Test User",
            organization: "Test Organization",
            version: browser.runtime.getManifest().version,
            date: Date.now(),
            lang: navigator.language
        };
        const testUrl = rawUrl.replace(/{{(\w+)}}/g, (placeholder, key) =>
            key in values ? encodeURIComponent(values[key]) : placeholder
        );

        debugLog("Test URL:", testUrl);
        const response = await fetch(testUrl, { signal: AbortSignal.timeout(20 * 1000) });
        const type = (response.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();

        if (!response.ok)
        {
            showStatus(`Test failed: the server answered with HTTP ${ response.status }`, "error", anchor);
        } else if (type && !type.startsWith("text/"))
        {
            showStatus(`Test failed: not a signature, the server sent ${ type }`, "error", anchor);
        } else if (!(await response.text()).trim())
        {
            showStatus("Test failed: the server sent an empty signature", "error", anchor);
        } else
        {
            showStatus("Test successful, the server sent a signature", "success", anchor);
        }
    } catch (err)
    {
        console.error("Error during test:", err);
        showStatus(err.name === "TimeoutError" ? "Test failed: no answer within 20 seconds"
            : "Test failed: server not reachable", "error", anchor);
    }
}

// Render organizations and accounts in options
async function renderState() {
    const { organizations, identities } = await browser.runtime.sendMessage({ action: "getState" });
    renderOrganizations(organizations);
    renderEmailList(identities);
}

const ORG_TEXTS = {
    policy: { title: "Managed by", hint: "Set up by your administrator." },
    approved: { title: "Managed by", button: "Stop using", approve: false },
    pending: { title: "Signatures available from", button: "Use these settings", approve: true },
    declined: { title: "Not used:", button: "Use these settings", approve: true },
    error: { title: "Configuration problem at" }
};

function renderOrganizations(organizations) {
    const list = document.getElementById("organizationList");
    list.textContent = "";
    document.getElementById("organizationCard").hidden = organizations.length === 0;

    for (const org of organizations)
    {
        const texts = ORG_TEXTS[org.state];
        const row = addElement(list, "div", "organization");
        const info = addElement(row, "div");
        addElement(info, "strong").textContent = `${ texts.title } ${ org.domain }`;

        if (org.signatureHost)
        {
            addElement(info, "p", "hint").textContent = org.state === "pending"
                ? `Signatures will be loaded from ${ org.signatureHost }. Name, email address and organization of`
                + " your accounts on this domain can be sent there. Existing signatures will be overwritten,"
                + " and the organization can change the sender names."
                : `Signatures from ${ org.signatureHost }, updated every ${ formatInterval(org.config?.interval) }.`
                + (texts.hint ? ` ${ texts.hint }` : "");
        }
        if (org.error) addElement(info, "p", "hint error-text").textContent = `dynsign.json: ${ org.error }`;

        const actions = addElement(row, "div", "organization-actions");
        if (texts.button) addOrgButton(actions, org, texts.button, texts.approve);
        if (org.state === "pending") addOrgButton(actions, org, "Ignore", false);
    }
}

// Same default as DEFAULT_INTERVAL in background.js
function formatInterval(minutes = 15) {
    return minutes % 60 === 0 ? `${ minutes / 60 } h` : `${ minutes } min`;
}

function addElement(parent, tag, className = "") {
    const element = document.createElement(tag);
    element.className = className;
    parent.appendChild(element);
    return element;
}

function addOrgButton(parent, org, text, approved) {
    const button = addElement(parent, "button", approved ? "primary" : "");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", async () => {
        button.disabled = true;
        const response = await browser.runtime.sendMessage({
            action: "setOrgApproval", domain: org.domain, signatureHost: org.signatureHost, approved
        });
        await renderState();
        if (approved) showRefreshResult(response, document.getElementById("organizationList"));
    });
}

function renderEmailList(identities) {
    const emailListDiv = document.getElementById("emailList");
    emailListDiv.textContent = ""; // clear first

    for (const identity of identities)
    {
        const row = addElement(emailListDiv, "div", "account");
        row.dataset.email = identity.email;
        const label = addElement(row, "label", "account-main");
        const checkbox = addElement(label, "input");
        checkbox.type = "checkbox";
        checkbox.value = identity.email;
        checkbox.checked = identity.enabled;
        checkbox.disabled = !identity.editable;
        checkbox.addEventListener("change", saveEmailSettings);

        const text = addElement(label, "span", "account-text");
        addElement(text, "span").textContent = `${ identity.name } <${ identity.email }>`;
        const source = addElement(text, "span", "account-source");
        source.textContent = source.title = describeSource(identity);

        if (identity.managedBy)
        {
            const lock = addElement(row, "span", "icon icon-lock");
            lock.title = `Managed by ${ identity.managedBy }`;
            continue;
        }

        const edit = addElement(row, "button", "icon-button");
        edit.type = "button";
        edit.title = "Set a URL for this account";
        edit.setAttribute("aria-label", `Set a URL for ${ identity.email }`);
        addElement(edit, "span", "icon icon-pencil");
        edit.addEventListener("click", () => openUrlEditor(row, identity));
    }
}

function describeSource(identity) {
    if (identity.excluded) return `Excluded by ${ identity.managedBy }`;
    if (identity.source === "organization") return `${ identity.managedBy }: ${ identity.url }`;
    if (identity.source === "account") return identity.url;
    return identity.url ? "Default URL" : "No URL set";
}

// Inline editor for the URL of one account
function openUrlEditor(row, identity) {
    document.querySelector(".account-editor")?.remove();

    const editor = document.createElement("div");
    editor.className = "account-editor";
    row.after(editor);

    const input = addElement(editor, "input");
    input.type = "text";
    input.spellcheck = false;
    input.value = identity.source === "account" ? identity.url : "";
    input.placeholder = "Own signature URL, empty for the default URL";
    input.setAttribute("aria-label", `Signature URL for ${ identity.email }`);

    const actions = addElement(editor, "div", "account-editor-actions");
    const addButton = (label, className, onClick) => {
        const button = addElement(actions, "button", className);
        button.type = "button";
        button.textContent = label;
        button.addEventListener("click", () => onClick(button));
        return button;
    };

    const save = addButton("Save", "primary", button =>
        whileBusy(button, "Saving…", () => saveIdentityUrl(identity.email, input.value.trim(), actions)));
    addButton("Test", "", button =>
        whileBusy(button, "Testing…", () => testSignatureUrl(input.value.trim(), actions)));
    if (identity.source === "account")
    {
        addButton("Use default", "", button =>
            whileBusy(button, "Saving…", () => saveIdentityUrl(identity.email, "", actions)));
    }
    addButton("Cancel", "", () => editor.remove());

    input.addEventListener("keydown", event => {
        if (event.key === "Enter") save.click();
        if (event.key === "Escape") editor.remove();
    });
    input.focus();
}

async function saveIdentityUrl(email, url, anchor) {
    if (url && !isValidHttpUrl(url))
    {
        showStatus("Invalid URL. Please specify with http:// or https://", "error", anchor);
        return;
    }

    const { identityUrls = {} } = await browser.storage.local.get("identityUrls");
    if (url) identityUrls[email] = url;
    else delete identityUrls[email];
    await browser.storage.local.set({ identityUrls });

    // Load the signature right away, so the result is visible
    const response = await browser.runtime.sendMessage({ action: "refreshSignature" });
    await renderState();
    const row = [...document.querySelectorAll("#emailList .account")].find(element => element.dataset.email === email);
    showRefreshResult(response, row);
}

// Save email-specific settings
async function saveEmailSettings() {
    const { emailSettings = {} } = await browser.storage.local.get("emailSettings");
    // Locked accounts keep the user's own choice for when they are unlocked again
    document.querySelectorAll("#emailList .account-main input[type=checkbox]:not(:disabled)").forEach(cb => {
        emailSettings[cb.value] = cb.checked;
    });
    await browser.storage.local.set({ emailSettings });
    debugLog("Email settings saved:", emailSettings);
}

// Helper for http check
function isValidHttpUrl(value) {
    try
    {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch (_)
    {
        return false;
    }
}

function showRefreshResult(response, anchor) {
    if (response.success)
    {
        showStatus("Signature now refreshed!", "success", anchor);
    } else
    {
        showStatus("Error: " + response.error, "error", anchor);
    }
}

// Disables the button and shows what it is doing, until the task is done
async function whileBusy(button, label, task) {
    const text = button.textContent;
    button.disabled = true;
    button.textContent = label;
    try
    {
        return await task();
    } finally
    {
        button.disabled = false;
        button.textContent = text;
    }
}

// The message appears below anchor, next to the button that was clicked.
// Kept in a variable, because re-rendering a list can take it out of the page.
// Only the newest message counts: an older timer must not hide it.
const statusEl = document.getElementById("status");
let statusTimer;
function showStatus(msg, type = "info", anchor = document.querySelector(".form-actions")) {
    anchor.after(statusEl);
    statusEl.textContent = msg;

    statusEl.classList.remove("success", "error", "info");
    statusEl.classList.add(type);
    statusEl.style.display = "block";

    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
        statusEl.style.display = "none";
        statusEl.textContent = "";
    }, type === "error" ? 8000 : 5000);
}


async function debugLog(...args) {
    const { debug } = await browser.storage.local.get("debug");
    if (debug)
    {
        console.log(...args);
    }
}

