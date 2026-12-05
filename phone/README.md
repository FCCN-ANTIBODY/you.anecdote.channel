# phone

Deploy from a phone with Scriptable, the token released from your vault each run.

In Scriptable, a new script named `trade`, holding only:

    const src = await new Request("https://raw.githubusercontent.com/FCCN-ANTIBODY/you.anecdote.channel/main/phone/trade.js").loadString()
    await new (Object.getPrototypeOf(async () => {}).constructor)(src)()

In Shortcuts, a Shortcut named `trade` with one action, Scriptable's Run Script: script `trade`,
parameter Shortcut Input, Run In App on. It carries the vault's release back to Scriptable.

Run `trade`. It opens the release page; the gesture hands the keys back, and it deploys.
