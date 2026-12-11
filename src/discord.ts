/** Discord launches an Activity with ?frame_id=…&instance_id=…; plain web visits never have frame_id. */
export const inDiscord = new URLSearchParams(globalThis.location?.search).has('frame_id');

export interface DiscordLaunch {
  /** Same for everyone in one Activity launch: the key of their shared room. */
  instanceId: string;
  /** Discord display name, or null when OAuth is off, declined or failed. */
  name: string | null;
  /** Discord picture as `userId/avatarHash`; null without OAuth or a custom picture. */
  avatar: string | null;
  openLink(url: string): void;
  /** Rich Presence on the player's profile; does nothing without the rpc.activities.write grant. */
  setActivity(details: string, state: string): void;
}

/** Server nickname first, then the Discord display name, then the username. */
export function discordName(user: { global_name?: string | null; username: string }, nick?: string | null): string | null {
  // 16 UTF-16 units is the server's limit; drop an emoji the cut split in half.
  const name = (nick?.trim() || user.global_name || user.username).trim().slice(0, 16).replace(/[\uD800-\uDBFF]$/, '').trim();
  return name.length >= 2 ? name : null;
}

const within = <T>(ms: number, p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

/** Handshake with the Discord client, then (if the server has the secret) fetch the player's Discord name. */
export async function startDiscord(): Promise<DiscordLaunch> {
  const queryInstance = new URLSearchParams(location.search).get('instance_id') ?? '';
  const plain: DiscordLaunch = { instanceId: queryInstance, name: null, avatar: null, openLink: (url) => window.open(url, '_blank'), setActivity: () => {} };
  const config = await fetch('/api/discord/config')
    .then((res) => (res.ok ? (res.json() as Promise<{ clientId: string; oauth: boolean }>) : null))
    .catch(() => null);
  if (!config) return plain; // the SDK cannot start without a client id

  const start = Date.now();
  let sdk: import('@discord/embedded-app-sdk').DiscordSDK;
  try {
    const { DiscordSDK } = await import('@discord/embedded-app-sdk');
    sdk = new DiscordSDK(config.clientId); // throws when a launch param is missing
  } catch {
    return plain; // chunk failed to load or bad launch: the button must still work
  }
  const launch: DiscordLaunch = {
    instanceId: sdk.instanceId || queryInstance,
    name: null,
    avatar: null,
    openLink: (url) => void sdk.commands.openExternalLink({ url }).catch(() => {}),
    setActivity: (details, state) =>
      void sdk.commands.setActivity({ activity: { type: 0, details, state, timestamps: { start } } }).catch(() => {}),
  };
  try {
    // Outside the real Discord client ready() never settles.
    await within(3000, sdk.ready());
    if (!config.oauth) return launch;
    const { code } = await sdk.commands.authorize({
      client_id: config.clientId,
      response_type: 'code',
      state: '',
      prompt: 'none',
      scope: ['identify', 'guilds.members.read', 'rpc.activities.write'],
    });
    const res = await fetch('/api/discord/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, guildId: sdk.guildId }),
    });
    if (!res.ok) return launch;
    const { access_token, nick } = (await res.json()) as { access_token: string; nick?: string | null };
    const { user } = await sdk.commands.authenticate({ access_token });
    launch.name = discordName(user, nick);
    launch.avatar = user.avatar ? `${user.id}/${user.avatar}` : null;
  } catch {
    // Declined or failed: the player types a name, the room still comes from the instance.
  }
  return launch;
}
