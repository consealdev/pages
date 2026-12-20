---
title: Syncing through Dropbox
description: "@consealdev/conseal/cloud/dropbox syncs records and runs the circle in the app's folder on the user's own Dropbox, signed in from the browser, with no server."
sidebar:
    label: Dropbox
    order: 0
---

`@consealdev/conseal/cloud/dropbox` puts the user's records and their
circle on the user's own Dropbox, with no server. The browser signs in to
Dropbox with no app secret, and the two transports read and write the
sealed records and the circle's files in the app's folder there.
`SyncEngine` and `CircleClient` take them in place of the
[fetch transports](/docs/sync/backend/), and everything else about
[sync](/docs/sync/overview/) stays as it is.

An app that doesn't import this entry point loads none of its code.

## Setting up the Dropbox app

Create the app in the [Dropbox App Console](https://www.dropbox.com/developers/apps):

- **Access:** *App folder*, so the app sees only its own folder,
  `Apps/<app name>` on the user's Dropbox.
- **Permissions:** `files.metadata.read`, `files.content.read` and
  `files.content.write`.
- **OAuth 2:** add the address Dropbox sends the user back to under
  *Redirect URIs*, and leave *Allow public clients* on.

The app key is all the browser needs. Neither it nor the redirect address
is secret, and the app secret stays unused.

## Signing in

`startDropboxSignIn` returns the address of Dropbox's consent page.
`finishDropboxSignIn`, on the page Dropbox sends the user back to, checks
the return and exchanges it for the tokens:

```ts
import { finishDropboxSignIn, startDropboxSignIn } from '@consealdev/conseal/cloud/dropbox';

const app = { appKey: 'your-app-key', redirectUri: 'https://app.example/dropbox' };

// "Connect Dropbox"
location.assign(await startDropboxSignIn(app));

// On https://app.example/dropbox
const tokens = await finishDropboxSignIn(app, location.href);
await saveTokens(tokens);
```

The sign-in uses PKCE. Its verifier and `state` wait in `sessionStorage`
for the return, which they match once only: a return that another tab
started, that was used already, or that was forged is refused. Pass
`storage` in the options to keep them elsewhere, as in Node.

The tokens are `{ accessToken, expiresAt, refreshToken }`. Keep them on
the device only, where the app keeps its other data, such as IndexedDB.
The refresh token gets new access tokens until the user disconnects the
app in Dropbox.

`finishDropboxSignIn` throws `DropboxSignInError`, whose `code` says why:

| `code` | When |
|---|---|
| `access_denied` | The user declined on Dropbox's consent page |
| `dropbox_error` | Dropbox sent the user back with another error |
| `state_mismatch` | The return doesn't match a sign-in this tab started |
| `no_code` | The return carries no authorization code |
| `exchange_failed` | Dropbox didn't exchange the code for tokens |

When Dropbox doesn't answer the code exchange within a minute, it throws
a `DOMException` named `TimeoutError` instead.

### Refreshing the tokens

`refreshDropboxTokens(appKey, tokens)` gets a new access token with the
refresh token, and returns the tokens to keep in place of the old ones.
`dropboxTokenSource` calls it for the app; call it directly when the app
handles its tokens itself.

| Answer | Throws |
|---|---|
| Dropbox no longer takes the refresh token: the user disconnected the app | `SyncTransportError` with status 401 and code `invalid_grant`. Sign in again |
| Any other answer that isn't a success | `SyncTransportError`, with Dropbox's status |
| A success with no access token in it | `SyncProtocolError` |
| No answer within a minute | `DOMException` named `TimeoutError` |

## The transports

Both transports take the same two options: `accessToken`, a function that
returns a fresh token, and `folder`. `dropboxTokenSource` makes that
function from the tokens the app keeps:

```ts
import { CircleClient, SyncEngine } from '@consealdev/conseal/sync';
import {
    DropboxCircleTransport, DropboxSyncTransport, dropboxTokenSource,
} from '@consealdev/conseal/cloud/dropbox';

const accessToken = dropboxTokenSource({ appKey: app.appKey, load: loadTokens, save: saveTokens });

const circle = new CircleClient({
    transport: new DropboxCircleTransport({ accessToken, folder: '' }),
});
const syncTransport = new DropboxSyncTransport({ accessToken, folder: '', collections });
const sync = new SyncEngine<Notes>({ collections, transport: syncTransport, store, keyring: circle });
```

| Option | |
|---|---|
| `accessToken` | `(expired?: string) => Promise<string>`: the access token for each request. When Dropbox refuses one as expired, the transport calls it again with that token |
| `folder` | Where the app's data goes in its space: `''` for the root, which an App folder app sees as `Apps/<app name>`, or a path such as `/conseal`. Give both transports the same one |
| `collections` | `DropboxSyncTransport` only. The registry the app gives `SyncEngine` |
| `fetch` | The `fetch` to call Dropbox with. The global one by default |

The constructors throw `TypeError` for a `folder` that isn't `''` or a
path such as `/conseal`. `DropboxSyncTransport` throws `SyncConfigError`
for a collection id that isn't 1 to 64 of letters, digits, `_` and `-`,
for one that starts with `_`, which marks the engine's own, and for two
that differ only in case, since Dropbox's paths don't tell them apart.
The sign-in helpers, `dropboxTokenSource` and `revokeDropboxToken` take a
`fetch` in their options too.

`dropboxTokenSource` takes the app key, `load`, which returns the tokens
the app keeps or `undefined`, and `save`, which keeps the tokens a
refresh returns. It refreshes the access token 5 minutes before it
expires, or when Dropbox has refused it, and calls made at once share one
refresh. An app with a Dropbox token of its own can pass any function in
its place.

### In the folder

```
sync/<collectionId>/<recordId>/<recordId>.<n>.json   version n of a record, or a tombstone
sync/<collectionId>/<recordId>/<blobId>              a sealed blob
circle/commitment.json                               the AEK commitment, written once
circle/commitment.<generation>.json                  the commitment of a later generation, written once
circle/history/<commitment>.json                     the earlier AEKs, sealed under the AEK with that commitment (lowercase hex)
circle/devices/<deviceId>.json                       a device's wrapped AEK, and its name and platform sealed
circle/joins/<challengeId>.json                      a join request
circle/joins/<challengeId>.answer.json               its answer, written once
```

A record's version is the `n` in its file's name. The transport never
writes over a record: a save creates version `n + 1`, which Dropbox refuses
when a file is there already, and the refusal is the conflict the engine
merges, as it does with a server. A save also deletes the older versions. A
pull lists what changed since Dropbox's cursor, and downloads each version
that is new. A record file deleted in Dropbox, rather than through a delete
in the app, is passed over. A file edited by hand doesn't open: a device
that reads it reports it and passes over it, and a device that already
holds that version doesn't read it again, so its next save replaces it.

The [OneDrive](/docs/cloud/onedrive/) and [folder](/docs/cloud/folder/)
transports keep the same files in the same folders, so data copied from one
of the three storages to another opens as it is.

The keyring, which carries the user's [identity](/docs/sync/identity/),
is a record like the others, in `sync/_keyring/`, which file browsers
show before the app's collections. When its file is deleted, the next
sync of a device that holds it writes it back. When a device that
doesn't hold it syncs first, that device makes a new one, which every
device then takes.

The transport sizes a sync to Dropbox: a record's ciphertext up to about
112 MB and a blob up to 150 MB, what one upload takes, and 100 records
to a push or a pull. Pushes go one after another, since Dropbox throttles
writes made at once. `recordIds(collectionId)` gives the ids of the records
the collection has a file for, deleted records' tombstones too, so an app
can find the files deleted outside it.

### Syncing on a change

`DropboxSyncTransport.waitForChange` waits for any device to change the
app's records, using Dropbox's long poll. It returns `true` once there is
a change, and `false` after 90 seconds with none, or up to 90 more, as
Dropbox adds. Sync once before the first call, then loop while the app is
open:

```ts
import { SyncTransportError } from '@consealdev/conseal/sync';

const watching = new AbortController();   // abort it when the app closes
await sync.sync();
while (!watching.signal.aborted) {
    try {
        if (await syncTransport.waitForChange(watching.signal)) await sync.sync();
    } catch (error) {
        if (watching.signal.aborted) break;
        if (error instanceof SyncTransportError && error.status === 401) throw error;
        await new Promise(resolve => setTimeout(resolve, 5_000));
    }
}
```

Aborting the signal ends the wait, which throws the signal's reason, and
the loop. A sign-in to redo, a `SyncTransportError` with status 401, ends
it too. On any other failure, such as a network failure or a wait Dropbox
doesn't answer within 4 minutes, the loop waits 5 seconds and calls again.

## What an answer throws

| Answer | Throws |
|---|---|
| The user has to sign in to Dropbox again | `SyncTransportError` with status 401: code `signed_out` when `load` finds no tokens, `invalid_grant` when Dropbox no longer takes the refresh token, or Dropbox's own |
| Dropbox throttles the requests | Nothing at first: the transport waits as long as Dropbox asks and tries again, up to 3 times. Then `SyncTransportError` with status 429 and `retryAfter` |
| Any other answer that isn't a success | `SyncTransportError`, with Dropbox's status |
| A network failure | What `fetch` threw, as it threw it |
| No answer in time | `DOMException` named `TimeoutError`, which names the call and its limit. The request is cancelled |

Every call has a time limit, since a request over a connection that died
gets no answer at all: Dropbox has 60 seconds to answer, plus a second
for each 10 kB the call moves, an upload's bytes or a download's. A long
poll also gets the time Dropbox may hold it, 90 seconds and up to 90
more, so `waitForChange` gives up after 4 minutes. A sync ends at the
first call that runs out of time
([what a sync reports](/docs/sync/records/)).

The circle transport refuses what the circle's rules refuse with the
contract's codes, such as `circle_exists`, `join_expired` and
`last_device`, as a backend would.

## Signing out

`revokeDropboxToken(accessToken)` ends the device's sign-in at Dropbox:
its access token, and its refresh token with it, stop working. Forget the
tokens on the device either way. When Dropbox doesn't answer within a
minute, it throws a `DOMException` named `TimeoutError`. Removing the app
from the connected apps in the user's Dropbox settings ends every
device's sign-in at once.

## Security

There is no server to keep the circle's rules, so each device keeps them,
and anyone with the user's Dropbox login can break them, though not open
anything.

A rotation of the circle's key writes the history first, in a file named
for the new commitment in lowercase hex of its 32 bytes, so an attempt that
doesn't take writes over nothing the circle uses. It then takes the
commitment, by adding `circle/commitment.<generation>.json`, which Dropbox
creates only when no such file exists, and the circle's commitment is the
file of the highest generation. So one of two rotations that start together
gets `stale_rotation`. After that it writes its own device file, and
deletes the other devices' files, the waiting joins and the earlier
history. A rotation sent again after it stopped part way finishes it. A
device whose file is deleted joins again through the ceremony.

Nothing here checks a rotation's proof of the current key: the files keep no
verifier, and anyone with the Dropbox login can write them. That login can
delete the circle's files already, so it adds no reach.

Revoking a device deletes its file in `circle/devices/` and nothing
more: the device keeps every sign-in it has on Dropbox, and opens new
records with the AEK it holds. It is locked at rest only when the app
keeps the AEK in memory (`aekInMemory`) or has called `lock()`. Tell the
user how to end every Dropbox sign-in the device has, in Dropbox's
settings:

1. Change the password first, if whoever holds the device may know it,
   so they can't sign in again during the steps below. A password change
   alone doesn't end the app's tokens.
2. Unlink the device from the devices Dropbox lists. Dropbox's desktop
   app reaches the whole Dropbox, the app's folder included, with no
   token of the app's, and syncs it to the device's disk. On paid plans,
   Dropbox can also delete its files from a computer the next time it
   comes online.
3. End the device's sessions on dropbox.com. Its browser keeps one from
   the sign-in, and could sign the app in again with it.
4. Disconnect the app under the connected apps, which ends all of its
   tokens, on every device.

Then sign the app in again on the devices kept.

The [threat model's page on the user's own storage](/docs/security/own-storage/)
says what the login alone can and can't do, what a revoked device keeps,
and what Dropbox learns.
