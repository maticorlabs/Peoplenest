# On other devices

After the installation Peoplenest is reachable only on the PC on which it runs. Phones, other PCs and WhatsApp need a public https address. Peoplenest itself never opens your network.

## A public address with a tunnel

A tunnel connects an https address with the PC without opening a port in the router. This is how it works with Cloudflare; other providers are similar.

1. You need an own domain that is managed at Cloudflare.
2. In the Cloudflare dashboard open Networking, Tunnels, and create a tunnel. Run the shown command on the PC with Peoplenest. Windows may ask for administrator rights.
3. Open the tunnel, choose Routes, Add route, Published application. Enter a name such as `hr`, your domain, and as service `http://localhost:4310`.
4. Enter the address, for example `https://hr.example.com`, in Peoplenest under Company, Public address. Peoplenest refuses every other name.
5. Open the address on your phone. The sign-in page has to appear.

For a quick trial without a domain, `cloudflared tunnel --url http://localhost:4310` shows a temporary address. It changes with every start and is not meant for daily use.

On a server, put a reverse proxy with https, such as Caddy or nginx, in front of `http://127.0.0.1:4310` and pass on the host name.

**Before you make the address public:** use long passwords for administrators and HR, block accounts that nobody needs, and make a backup.

## Install the application

The application is the web page with an own icon and window. It needs a connection to the server; personal data are not kept on the device.

| Device | How |
|---|---|
| Windows, Edge | Menu with the three dots, Apps, install this site as an app |
| Windows, Chrome | Symbol for installing in the address bar, or menu, Cast, save and share, Install page as app |
| Android, Chrome | Menu with the three dots, Add to home screen, Install |
| iPhone, iPad | In Safari: Share, Add to Home Screen |

On the PC itself this also works with `http://localhost:4310`; on all other devices only with the https address.
