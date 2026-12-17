# DynSign

**DynSign** is a Thunderbird extension that dynamically inserts a signature into your emails.
It allows you to keep your email signature up to date without having to manually edit it in Thunderbird.

## Features

- 🔄 **Dynamic signature loading**: Fetches your signature from a remote URL.
- ⏱️ **Automatic updates**: Refreshes the signature at defined intervals.
- 🖱️ **Manual refresh**: Update the signature instantly via a toolbar button.
- ⚡ **Seamless integration**: The signature is automatically appended to your composed emails.
- 🏢 **Central management**: Organizations can publish the settings on their mail domain.

## Screenshots

### Extension settings

![Settings Screenshot](docs/screenshots/screen-options.png)

### Toolbar button

![Toolbar Screenshot](docs/screenshots/screen-popup.png)

## Use Cases

- Centralized signature management for teams.
- Company-wide signature updates without user interaction.
- Rotating or time-based signatures (e.g., campaigns, promotions).

## Installation

1. Clone or download this repository.
2. In Thunderbird, go to **Add-ons and Themes** → **Extensions**.
3. Click on the gear icon and select **Install Add-on From File…**.
4. Choose the `.xpi` file you built from this project.

## Configuration

- Set the **signature URL** in the extension’s settings.
- Define the **update interval** or use the **manual refresh** button.

## Central management

An organization can publish the settings for all accounts on its mail domain. DynSign looks for them at

1. `https://example.com/.well-known/dynsign.json`
2. `https://dynsign.example.com/dynsign.json`

where `example.com` is the part after the `@`. See [dynsign.json](docs/examples/dynsign.json) for an example.

| Key | Required | Meaning |
|---|---|---|
| `version` | yes | Always `1` |
| `signatureUrl` | yes | Signature URL, `https://` only. Supports the same placeholders as the settings page |
| `interval` | no | Update interval in minutes, 5 to 1440 (default: 15) |
| `exclude` | no | Email addresses DynSign must not touch |
| `composeHtml` | no | `true`: compose in HTML, `false`: compose in plain text |
| `locked` | no | `true`: users cannot deselect single accounts in DynSign |

- Users have to approve the settings once, and again if the host of `signatureUrl` changes.
- If the server is unreachable, the last known settings stay active. To withdraw them, delete the file so that the server answers with 404.
- The file is public. Do not put secrets into it.
- Public mail providers such as Gmail or GMX are never queried.

### Without user interaction

Administrators can install DynSign and approve domains with a Thunderbird policy. See [policies.json](docs/examples/policies.json) for an example.

The signature position in replies and the sending format cannot be changed by extensions, so they are not part of `dynsign.json`. The example policy sets them as Thunderbird defaults instead. They apply to **all** accounts for which the user has not chosen something else:

| Preference | Values |
|---|---|
| `mail.identity.default.reply_on_top` | `0`: reply below the quote, `1`: above the quote |
| `mail.identity.default.sig_bottom` | `true`: signature below the quote, `false`: below the reply |
| `mail.identity.default.sig_on_reply`, `mail.identity.default.sig_on_fwd` | Add the signature to replies / forwards |
| `mail.default_send_format` | `0`: automatic, `1`: plain text, `2`: HTML, `3`: both |

## Development

If you want to build or modify the extension:

```bash
git clone https://github.com/vozodo/DynSign.git
cd DynSign
```

You can then package it into a `.xpi` file and load it into Thunderbird for testing.

## Contributing

Enjoying DynSign? A [review on Thunderbird Add-ons](https://addons.thunderbird.net/thunderbird/addon/dynsign/) helps others find it.
Something is not working? Please [open an issue](https://github.com/vozodo/DynSign/issues).

Contributions, issues, and feature requests are welcome!
Feel free to open an issue or submit a pull request.

## License

This project is licensed under the [GNU GPL Version 3](LICENSE).
