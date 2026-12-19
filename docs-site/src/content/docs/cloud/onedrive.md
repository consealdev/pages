---
title: Syncing through OneDrive
description: "@consealdev/conseal/cloud/onedrive syncs records and runs the circle in the app's folder on the user's personal OneDrive, signed in from the browser."
sidebar:
    label: OneDrive
    order: 1
---

`@consealdev/conseal/cloud/onedrive` puts the user's records and their
circle on the user's own OneDrive, with no server. The browser signs in to
the user's personal Microsoft account with no app secret, and the two
transports read and write the sealed records and the circle's files in the
app's folder there. `SyncEngine` and `CircleClient` take them in place of
the [fetch transports](/docs/sync/backend/), and everything else about
[sync](/docs/sync/overview/) stays as it is.

It works with personal Microsoft accounts, such as an outlook.com, hotmail
or live.com address. A work or school account is refused when the sign-in
starts.

An app that doesn't import this entry point loads none of its code.

## Setting up the app

Register the app in the
[Microsoft Entra admin center](https://entra.microsoft.com), under *App
registrations*:

- **Supported account types:** *Personal Microsoft accounts only*.
- **Redirect URI:** add the address Microsoft sends the user back to
  under the platform *Single-page application*, exactly as the app gives
  it as `redirectUri`. Microsoft takes `http` for `localhost` only.
- **API permissions:** the delegated Microsoft Graph permission
  `Files.ReadWrite.AppFolder`, so the app sees only its own folder,
  `Apps/<app name>` on the user's OneDrive. The sign-in also asks for
  `offline_access`, `openid` and `profile`.
- **Branding:** the *name* is the folder's name. Give a home page and
  links to the terms of service and the privacy statement, which
  Microsoft's consent page shows to the user.

The application (client) ID is all the browser needs. Neither it nor the
redirect address is secret, and the app has no client secret. Microsoft's
consent page marks an app whose publisher it hasn't verified as
*unverified*. Publisher verification is Microsoft's process, with
requirements of its own, and Microsoft says an app registered with a
Microsoft account can't be verified. So the consent page may show the
app as unverified: look at it with a test account before the app ships,
and tell the users what they will see.

### The Content Security Policy

An app with a strict Content Security Policy lists the hosts the sign-in
and the transports call in `connect-src`:

- `https://login.microsoftonline.com`, for the sign-in's token calls
- `https://graph.microsoft.com`, for every file call
- `https://my.microsoftpersonalcontent.com`, where Graph redirected a
  download to when this was checked. Microsoft doesn't promise that
  host, so watch the browser's console for a blocked one when a download
  fails

The sign-in page itself is a navigation, not a `connect-src` call.

## Signing in

`startOneDriveSignIn` returns the address of Microsoft's sign-in page.
`finishOneDriveSignIn`, on the page Microsoft sends the user back to,
checks the return and exchanges it for the tokens:

```ts
import { finishOneDriveSignIn, startOneDriveSignIn } from '@consealdev/conseal/cloud/onedrive';

const app = { clientId: 'your-client-id', redirectUri: 'https://app.example/onedrive' };

// "Connect OneDrive"
location.assign(await startOneDriveSignIn(app));

// On https://app.example/onedrive
const tokens = await finishOneDriveSignIn(app, location.href);
await saveTokens(tokens);
```

The sign-in uses PKCE. Its verifier and `state` wait in `sessionStorage`
for the return, which they match once only: a return that another tab
started, that was used already, or that was forged is refused. Pass
`storage` in the options to keep them elsewhere, as in Node.

The tokens are `{ accessToken, expiresAt, refreshToken, loginHint }`. Keep
them on the device only, where the app keeps its other data, such as
IndexedDB. `loginHint` is the account's sign-in name, from the id token,
and is left out when Microsoft sends none.

`finishOneDriveSignIn` throws `OneDriveSignInError`, whose `code` says why:

| `code` | When |
|---|---|
| `access_denied` | The user declined on Microsoft's sign-in page |
| `microsoft_error` | Microsoft sent the user back with another error |
| `state_mismatch` | The return doesn't match a sign-in this tab started |
| `no_code` | The return carries no authorization code |
| `exchange_failed` | Microsoft didn't exchange the code for tokens |

When Microsoft doesn't answer the code exchange within a minute, it throws
a `DOMException` named `TimeoutError` instead.

### Signing in again every 24 hours

Microsoft ends a browser app's refresh token 24 hours after the sign-in,
whatever the user does: refreshing gives new access tokens, which last an
hour, and doesn't extend the day. So the app signs in again once a day.

Keep `tokens.loginHint`, and pass it to `startOneDriveSignIn` when the
token source throws `invalid_grant`:

```ts
location.assign(await startOneDriveSignIn(app, { loginHint: hint }));
```

Microsoft then skips its account picker. A user who is still signed in to
Microsoft sees one page asking to confirm the app, and one who isn't is
asked for their password. The sign-in sends no `prompt=none`, which
Microsoft answers with `interaction_required` to an app that comes back by
redirect.

### Refreshing the tokens

`refreshOneDriveTokens(clientId, tokens)` gets a new access token with the
refresh token, and returns the tokens to keep in place of the old ones.
`onedriveTokenSource` calls it for the app; call it directly when the app
handles its tokens itself.

| Answer | Throws |
|---|---|
| Microsoft no longer takes the refresh token: its 24 hours are over, or Microsoft wants the user to sign in | `SyncTransportError` with status 401 and code `invalid_grant`. Sign in again |
| Any other answer that isn't a success | `SyncTransportError`, with Microsoft's status |
| A success with no access token in it | `SyncProtocolError` |
| No answer within a minute | `DOMException` named `TimeoutError` |

## The transports

Both transports take the same two options: `accessToken`, a function that
returns a fresh token, and `folder`. `onedriveTokenSource` makes that
function from the tokens the app keeps:

```ts
import { CircleClient, SyncEngine } from '@consealdev/conseal/sync';
import {
    OneDriveCircleTransport, OneDriveSyncTransport, onedriveTokenSource,
} from '@consealdev/conseal/cloud/onedrive';

const accessToken = onedriveTokenSource({ clientId: app.clientId, load: loadTokens, save: saveTokens });

const circle = new CircleClient({
    transport: new OneDriveCircleTransport({ accessToken, folder: '' }),
});
const syncTransport = new OneDriveSyncTransport({ accessToken, folder: '', collections });
const sync = new SyncEngine<Notes>({ collections, transport: syncTransport, store, keyring: circle });
```

| Option | |
|---|---|
| `accessToken` | `(expired?: string) => Promise<string>`: the access token for each request. When Microsoft refuses one as expired, the transport calls it again with that token |
| `folder` | Where the app's data goes in its space: `''` for the folder itself, which is `Apps/<app name>`, or a path such as `/conseal`. Give both transports the same one |
| `collections` | `OneDriveSyncTransport` only. The registry the app gives `SyncEngine` |
| `fetch` | The `fetch` to call Microsoft with. The global one by default |

The constructors throw `TypeError` for a `folder` that isn't `''` or a
path such as `/conseal`. `OneDriveSyncTransport` throws `SyncConfigError`
for a collection id that isn't 1 to 64 of letters, digits, `_` and `-`,
for one that starts with `_`, which marks the engine's own, and for two
that differ only in case, since OneDrive's paths don't tell them apart.
The sign-in helpers and `onedriveTokenSource` take a `fetch` in their
options too.

`onedriveTokenSource` takes the client ID, `load`, which returns the
tokens the app keeps or `undefined`, and `save`, which keeps the tokens a
refresh returns. It refreshes the access token 5 minutes before it
expires, or when Microsoft has refused it, and calls made at once share
one refresh. An app with a Microsoft token of its own can pass any
function in its place.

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
writes over a record: a save creates version `n + 1`, with the flag that
makes OneDrive refuse a file that is there already. A refusal is the
conflict the engine merges, as it does with a server. OneDrive's own
check on a file's version isn't all-or-nothing, since two writes made a
moment apart with the same version can both succeed, so a record that was
replaced could lose an update unseen.

A save also deletes the older versions, so a device that built on an old
version writes to a number that is free again. After each write the
transport lists the record's folder: when a newer version is there, the
write is stale, so it deletes its own file and answers with the conflict.
A file left behind, such as when a connection died between a write and a
delete, is deleted by the next write, and merged by the engine meanwhile.
A delete writes a tombstone as the next version and deletes the record's
blobs.

The [Dropbox](/docs/cloud/dropbox/) and [folder](/docs/cloud/folder/)
transports keep the same files in the same folders, so data copied from one
of the three storages to another opens as it is.

A pull follows the change list of the collection's folder, which OneDrive
calls `delta`, and downloads each record that changed. A record file
deleted in OneDrive, rather than through a delete in the app, is passed
over. A file edited by hand doesn't open: a device that reads it reports it
and passes over it, and a device that already holds that version doesn't
read it again, so its next save replaces it.

The keyring, which carries the user's [identity](/docs/sync/identity/),
is a record like the others, in `sync/_keyring/`. When its file is
deleted, the next sync of a device that holds it writes it back. When a
device that doesn't hold it syncs first, that device makes a new one,
which every device then takes.

The transport sizes a sync to OneDrive: a record's ciphertext up to about
187 MB and a blob up to 250 MB, what one upload takes, and 100 records to
a push or a pull. Pushes go one after another, since OneDrive throttles
writes made at once. Each call takes a few hundred milliseconds and a sync
makes many, so a sync takes seconds. `recordIds(collectionId)` gives the
ids of the records the collection has a file for, deleted records'
tombstones too, so an app can find the files deleted outside it.

### Syncing on a change

OneDrive's change notifications need a server, so
`OneDriveSyncTransport.waitForChange` asks OneDrive what changed every 15
seconds. Each call waits the full 15 seconds, then returns `true` when
something under the app's records changed since the call before, and
`false` when nothing did. Sync once before the first call, then loop while
the app is open:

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

A `true` can come with no new record, such as when OneDrive reports a
folder's update: the sync then pulls nothing, and the loop waits again.
Aborting the signal ends the wait, which throws the signal's reason, and
the loop. A sign-in to redo, a `SyncTransportError` with status 401, ends
it too. On any other failure, such as a network failure, the loop waits 5
seconds and calls again.

## What an answer throws

| Answer | Throws |
|---|---|
| The user has to sign in to Microsoft again | `SyncTransportError` with status 401: code `signed_out` when `load` finds no tokens, `invalid_grant` when Microsoft no longer takes the refresh token, or Microsoft's own |
| OneDrive throttles the requests (`429`), or answers `503` or `409 resourceModified` | Nothing at first: the transport waits as long as OneDrive asks and tries again, up to 3 times. Then `SyncTransportError` with Microsoft's status, and `retryAfter` for a `429` or `503` |
| Any other answer that isn't a success | `SyncTransportError`, with Microsoft's status |
| A network failure | What `fetch` threw, as it threw it |
| No answer in time | `DOMException` named `TimeoutError`, which names the call and its limit. The request is cancelled |

A write can be refused after OneDrive made the file, as with
`409 resourceModified`. The transport sends such a write again, and when
the file is there with the bytes it sent, counts it as written.

Every call has a time limit, since a request over a connection that died
gets no answer at all: OneDrive has 60 seconds to answer, plus a second
for each 10 kB the call moves, an upload's bytes or a download's. A sync
ends at the first call that runs out of time
([what a sync reports](/docs/sync/records/)).

The circle transport refuses what the circle's rules refuse with the
contract's codes, such as `circle_exists`, `join_expired` and
`last_device`, as a backend would.

## Signing out

Forget the tokens on the device. The package has no call that ends a
token at Microsoft: the refresh token ends by itself 24 hours after the
sign-in, and removing the app under the permissions of the user's
Microsoft account takes back the access the user gave it, on every
device.

## Security

There is no server to keep the circle's rules, so each device keeps them,
and anyone with the user's Microsoft login can break them, though not open
anything.

A rotation of the circle's key adds `circle/commitment.<generation>.json`,
which OneDrive creates only when no such file exists, and the circle's
commitment is the file of the highest generation. One of two rotations that
start together gets `stale_rotation`, and the earlier files stay, so a
rotation that is late can't make a generation's file again. The rotation
writes the history in a file named for the new commitment in lowercase hex of
its 32 bytes first, so an attempt that doesn't take writes over nothing the
circle uses, then takes the commitment, writes its own device file, and
deletes the other devices' files, the waiting joins and the earlier history. A
rotation sent again after it stopped part way finishes it. A device whose file
is deleted joins again through the ceremony.

Nothing here checks a rotation's proof of the current key: the files keep no
verifier, and anyone with the OneDrive login can write them. That login can
delete the circle's files already, so it adds no reach.

Revoking a device deletes its file in `circle/devices/` and nothing
more: the device keeps every sign-in it has to the user's OneDrive, and
opens new records with the AEK it holds. It is locked at rest only when
the app keeps the AEK in memory (`aekInMemory`) or has called `lock()`.
Its refresh token ends 24 hours after its sign-in, and the access token it
holds lasts an hour. A browser that still holds the user's Microsoft
session can sign the app in again with one confirmation page and no
password. Tell the user how to cut the sign-ins the device has, in the
settings of their Microsoft account:

1. Change the password first, if whoever holds the device may know it,
   so they can't sign in again during the steps below.
2. Sign out everywhere, which Microsoft says ends the account's sessions
   in "browsers, apps, and anywhere else" the account is used to sign in,
   within 24 hours. Microsoft doesn't name OneDrive's own app there. That
   app reaches the whole OneDrive, the app's folder included, with the
   account's own sign-in and no token of the app's, so on a lost computer
   it may stay signed in until it is unlinked there. No way to unlink it
   from elsewhere was found in Microsoft's pages, and none was tested.
3. Remove the app under the account's app permissions, which takes back
   the access the user gave it, on every device. An access token the
   device already holds works until it expires.

Then sign the app in again on the devices kept.

The [threat model's page on the user's own storage](/docs/security/own-storage/)
says what the login alone can and can't do, why a record is never written
over, what a revoked device keeps, and what Microsoft learns.
