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
document.getElementById("save").addEventListener("click", async () => {
    const url = document.getElementById("url").value.trim();
    const interval = document.getElementById("interval").value;
    const debug = document.getElementById("debug").checked;


    try
    {
        await browser.storage.local.set({ url, interval, debug });

        await browser.runtime.sendMessage({ action: "settingsChanged" });

        showStatus("Settings saved!", "success");
    } catch (e)
    {
        console.error("Error while saving:", e);
        showStatus("Error while saving", "error");
    }
});


// clean refresh
document.getElementById("refreshNow").addEventListener("click", () => {
    browser.runtime.sendMessage({ action: "refreshSignature" })
        .then(response => {
            showRefreshResult(response);
            return renderState();
        })
        .catch(err => {
            console.error("Error during instant refresh:", err);
            showStatus("Error during refresh", "error");
        });
});

// Test Button
document.getElementById("testUrl").addEventListener("click", async () => {
    const rawUrl = document.getElementById("url").value.trim();
    if (!rawUrl)
    {
        showStatus("Please enter a URL first", "error");
        return;
    }

    // check if valid http/https
    if (!isValidHttpUrl(rawUrl))
    {
        showStatus("Invalid URL. Please specify with http:// or https://", "error");
        return;
    }

    try
    {
        // Replace placeholders with dummy values
        const testUrl = rawUrl
            .replace("{{email}}", encodeURIComponent("test@example.com"))
            .replace("{{name}}", encodeURIComponent("Test User"))
            .replace("{{organization}}", encodeURIComponent("Test Organization"))
            .replace("{{version}}", encodeURIComponent(browser.runtime.getManifest().version))
            .replace("{{lang}}", encodeURIComponent(navigator.language))
            .replace("{{date}}", new Date().toISOString().slice(0, 10));

        debugLog("Test URL:", testUrl);
        const response = await fetch(testUrl, { method: "GET" });

        if (response.ok)
        {
            showStatus(`Test successful (HTTP ${ response.status })`, "success");
        } else
        {
            showStatus(`Test failed (HTTP ${ response.status })`, "error");
        }
    } catch (err)
    {
        console.error("Error during test:", err);
        showStatus("Error retrieving URL", "error");
    }
});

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
                : `Signatures from ${ org.signatureHost }. ${ texts.hint || "" }`;
        }
        if (org.error) addElement(info, "p", "hint error-text").textContent = `dynsign.json: ${ org.error }`;

        const actions = addElement(row, "div", "organization-actions");
        if (texts.button) addOrgButton(actions, org, texts.button, texts.approve);
        if (org.state === "pending") addOrgButton(actions, org, "Ignore", false);
    }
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
        if (approved) showRefreshResult(response);
        await renderState();
    });
}

function renderEmailList(identities) {
    const emailListDiv = document.getElementById("emailList");
    emailListDiv.textContent = ""; // clear first

    for (const identity of identities)
    {
        const label = addElement(emailListDiv, "label");
        const checkbox = addElement(label, "input");
        checkbox.type = "checkbox";
        checkbox.value = identity.email;
        checkbox.checked = identity.enabled;
        checkbox.disabled = !identity.editable;
        checkbox.addEventListener("change", saveEmailSettings);

        label.appendChild(document.createTextNode(` ${ identity.name } <${ identity.email }>`));
        if (identity.managedBy)
        {
            addElement(label, "span", "tag").textContent =
                identity.excluded ? `excluded by ${ identity.managedBy }` : identity.managedBy;
        }
    }
}

// Save email-specific settings
async function saveEmailSettings() {
    const { emailSettings = {} } = await browser.storage.local.get("emailSettings");
    // Locked accounts keep the user's own choice for when they are unlocked again
    document.querySelectorAll("#emailList input[type=checkbox]:not(:disabled)").forEach(cb => {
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

function showRefreshResult(response) {
    if (response.success)
    {
        showStatus("Signature now refreshed!", "success");
    } else
    {
        showStatus("Error: " + response.error, "error");
    }
}

function showStatus(msg, type = "info") {
    const statusEl = document.getElementById("status");
    statusEl.textContent = msg;

    statusEl.classList.remove("success", "error", "info");

    statusEl.classList.add(type);

    statusEl.style.display = "block";

    setTimeout(() => {
        statusEl.style.display = "none";
        statusEl.textContent = "";
    }, 3000);
}


async function debugLog(...args) {
    const { debug } = await browser.storage.local.get("debug");
    if (debug)
    {
        console.log(...args);
    }
}

