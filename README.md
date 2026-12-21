# DynSign

**DynSign** is a Thunderbird extension that dynamically inserts a signature into your emails.
It allows you to keep your email signature up to date without having to manually edit it in Thunderbird.

## Features

- 🔄 **Dynamic signature loading**: Fetches your signature from a remote URL.
- ⏱️ **Automatic updates**: Refreshes the signature at defined intervals.
- 🖱️ **Manual refresh**: Update the signature instantly via a toolbar button.
- ⚡ **Seamless integration**: The signature is automatically appended to your composed emails.
- 🏢 **Central management**: Organizations can publish the settings on their mail domain.
- 👤 **Consistent sender names**: The signature server can set the sender name of each account.

## Screenshots

### Extension settings

<img src="docs/screenshots/screen-options.png" width="640" alt="DynSign settings with central management">

### Toolbar button

<img src="docs/screenshots/screen-popup.png" width="280" alt="DynSign popup in dark mode">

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

- Set the **default signature URL** in the extension’s settings. It is used for all accounts.
- Need a different signature for one account? Click the **pencil** next to it and enter its own URL.
- Define the **update interval** or use the **manual refresh** button.

Accounts managed by an organization show a **lock** and always use the organization’s URL.

Your signature server should answer with `text/html` (or `text/plain`) within 20 seconds. If it is down, slow, or sends an empty answer or an image, DynSign keeps the current signature and shows the error in the settings.

### Images in signatures

DynSign inserts the HTML exactly as your server delivers it, so you decide how images are included:

| | Linked (`https://…`) | Base64 (`data:image/png;base64,…`) |
|---|---|---|
| In the sent message | Stays a link, often blocked until the recipient loads images | Thunderbird turns it into a normal embedded image |
| Message size | Unchanged | Grows with every image |
| Can be changed later | Yes, even in old messages | No |

Recommendations for logos:

- **Format:** PNG with a transparent background. Use JPEG only for photos. Avoid GIF (jagged edges on transparent logos), and SVG and WebP (not supported by every mail client).
- **Size:** twice the display size, for example 200 px for a logo shown at 100 px. Reduce the colors (PNG-8, 64 colors are usually enough) and aim for less than 20 KB.
- **Dark mode:** dark text on a transparent background disappears. Use colors that work on both, or add a thin light outline.
- **HTML:** always set `width`, `height` and `alt`:

```html
<img src="data:image/png;base64,…" width="100" height="100" alt="Example Ltd." style="display:block">
```

#### Making a logo as small as possible

Pixel size and number of colors matter most. A transparent background makes practically no difference. The DynSign logo at 200 x 200 px, for example:

| | PNG file | As Base64 |
|---|---|---|
| All colors | 43.6 KB | 58.1 KB |
| 64 colors | 6.4 KB | 8.6 KB |

On Linux (packages `imagemagick`, `pngquant` and `optipng`):

```bash
convert logo.png -trim -resize 200x logo-small.png               # cut the empty border, 200 px wide
pngquant --force --output logo-small.png 64 logo-small.png       # reduce to 64 colors
optipng -o7 -strip all logo-small.png                            # compress without loss, drop metadata
base64 -w0 logo-small.png                                        # print the Base64 text
```

In the browser, [TinyPNG](https://tinypng.com) and [Squoosh](https://squoosh.app) do the same. Base64 always adds about a third to the file size. Less than 10 KB is small enough: going further mostly costs quality.

If your logo is an SVG, do not put it into the signature. Use it as the source for the PNG instead (package `librsvg2-bin`), then continue with `pngquant`:

```bash
rsvg-convert -w 200 logo.svg -o logo-small.png
```

## Central management

An organization can publish the settings for all accounts on its mail domain. DynSign looks for them at

1. `https://example.com/.well-known/dynsign.json`
2. `https://dynsign.example.com/dynsign.json`

where `example.com` is the part after the `@`. See [dynsign.json](docs/examples/dynsign.json) for an example.

| Key | Required | Meaning |
|---|---|---|
| `version` | yes | Always `1` |
| `signatureUrl` | yes | Signature URL, `https://` only. Supports the same placeholders as the settings page |
| `interval` | no | Update interval in minutes for the accounts of this domain, 5 to 1440 (default: 15). The user's own interval still applies to their other accounts |
| `exclude` | no | Email addresses DynSign must not touch |
| `composeHtml` | no | `true`: compose in HTML, `false`: compose in plain text |
| `locked` | no | `true`: users cannot deselect single accounts in DynSign |

- Users have to approve the settings once, and again if the host of `signatureUrl` changes.
- If the server is unreachable, the last known settings stay active. To withdraw them, delete the file so that the server answers with 404.
- The file is public. Do not put secrets into it.
- Public mail providers such as Gmail or GMX are never queried.

#### Sender names

The signature server can also set the **sender name** of each account. This keeps names consistent, for example `Anna Smith | Example Ltd.`.

- DynSign sends the **email address** to your signature URL.
- Your server looks up the person and returns the complete name in the **`X-DynSign-Name`** header (percent-encoded).
- Without the header, the name stays as it is.

See [signature.php](docs/examples/signature.php) for a complete example.

Good to know:

- Only works for accounts managed through `dynsign.json`, never for a URL entered by the user.
- Names must not contain `< > @ "` or `\` and are limited to 128 characters.
- If an account is no longer managed, DynSign restores the previous name (unless the user changed it in the meantime).
- Take the name from your own list, not from `{{name}}`. That placeholder contains the name currently set in Thunderbird.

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
