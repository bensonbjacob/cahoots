// Order matters: earlier rules see raw text, later rules see earlier placeholders.
// Multi-line and structured secrets go first so a later, looser rule can't
// redact half of them. PII runs before high_entropy so the latter's look-back
// window is the same on every pass (keeps redact() idempotent).
//
// Every pattern is bounded or anchored with a look-behind so the engine starts
// at most once per token run; no nested unbounded quantifiers.
//
// Transcripts often hold double-encoded JSON, so `\"` counts as a quote and a
// literal `\n`, `\r` or `\t` counts as a token boundary.

export interface Rule {
  category: string
  re: RegExp
  /** Text to keep before the placeholder (e.g. `API_KEY=`). */
  prefix?: (groups: string[]) => string
  /** Text to keep after the placeholder (e.g. a closing quote). */
  suffix?: (groups: string[]) => string
  /** The secret span, used for filtering and for quote handling. */
  secret?: (groups: string[]) => string
  /**
   * Return false to leave a candidate match untouched. Gets the secret with any
   * earlier placeholders stripped; a secret that is only placeholders is never
   * re-redacted (see index.ts), which is what keeps redact() idempotent.
   */
  accept?: (secret: string, groups: string[]) => boolean
}

export const placeholder = (category: string) => `[REDACTED:${category}]`

/** Not preceded by `cls`, or preceded by a literal `\n` / `\r` / `\t` escape. */
const after = (cls: string) => String.raw`(?:(?<!${cls})|(?<=\\[nrt]))`

/** Case-insensitive spelling of a literal word, so the rest of a pattern can stay case-sensitive. */
const ci = (w: string) => w.replace(/[A-Za-z]/g, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`)

/** An optionally backslash-escaped quote. */
const Q = String.raw`\\{0,3}["']`

/**
 * Body of a quoted string closed by back-reference `\N`. Escape-aware first
 * (`"ab\"cd"`); if that never closes, up to the first closing quote, so a
 * value ending in a backslash (`"C:\dir\"`) is still caught.
 */
const backref = (n: number) => '\\' + n
const quotedBody = (n: number, min: number) => {
  const q = backref(n)
  return String.raw`((?:(?!${q})(?:[^\n\\]|\\[^\n])){${min},}(?=${q})|(?:(?!${q})[^\n]){${min},}(?=${q}))`
}

const SECRET_WORDS = ['key', 'token', 'secret', 'password', 'passwd', 'passphrase', 'pwd', 'credential']

function shannon(s: string): number {
  const freq = new Map<string, number>()
  for (const c of s) freq.set(c, (freq.get(c) ?? 0) + 1)
  let h = 0
  for (const n of freq.values()) {
    const p = n / s.length
    h -= p * Math.log2(p)
  }
  return h
}

// Digits-only values (PINs, numeric keys) are secret unless the name is a count or limit.
const COUNT_WORDS = new Set(
  'tokens max min limit ttl size count len length timeout expiry expires expiration exp in port age bytes rate retries attempts version id'.split(' '),
)
const nameWords = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/)
const isCountName = (name: string) => nameWords(name).some((w) => COUNT_WORDS.has(w))
const numericOk = (s: string, name: string) => !/^\d+$/.test(s) || (s.length >= 4 && !isCountName(name))
const or = (a: string | undefined, b: string | undefined) => a ?? b ?? ''

const VENDOR_KEYS = [
  String.raw`sk-ant-[A-Za-z0-9_-]{20,}`,
  String.raw`sk-(?:proj-|svcacct-|admin-)?(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{20,}`,
  String.raw`(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}`,
  String.raw`whsec_[A-Za-z0-9+/=]{20,}`,
  String.raw`gh[pousr]_[A-Za-z0-9]{30,}`,
  String.raw`github_pat_[A-Za-z0-9_]{30,}`,
  String.raw`xox[abprse]-[A-Za-z0-9-]{10,}`,
  String.raw`(?:AKIA|ASIA)[A-Z0-9]{16}`,
  String.raw`AIza[A-Za-z0-9_-]{35}`,
  String.raw`re_(?=[a-z_]*[A-Z0-9])[A-Za-z0-9]{8,}_[A-Za-z0-9_]{16,}`,
  String.raw`pa-(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{30,}`,
  String.raw`(?:SK|AC)[0-9a-f]{32}`,
  String.raw`sb_(?:secret|publishable)_[A-Za-z0-9_-]{16,}`,
  String.raw`sbp_(?:oauth_)?[A-Za-z0-9]{20,}`,
  String.raw`GOCSPX-[A-Za-z0-9_-]{20,}`,
  String.raw`ya29\.[A-Za-z0-9._-]{20,}`,
  String.raw`1//0[A-Za-z0-9_-]{30,}`,
  String.raw`npm_[A-Za-z0-9]{30,}`,
  String.raw`glpat-[A-Za-z0-9_-]{20,}`,
  String.raw`hf_[A-Za-z0-9]{30,}`,
  String.raw`SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}`,
  String.raw`xai-[A-Za-z0-9]{30,}`,
  String.raw`gsk_[A-Za-z0-9]{30,}`,
  String.raw`shp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}`,
  String.raw`(?:pk|sk|tk)\.eyJ[\w-]{10,}\.[\w-]{10,}`,
  String.raw`sk_[a-f0-9]{32,}`,
  String.raw`ntn_[A-Za-z0-9]{30,}`,
  String.raw`secret_[A-Za-z0-9]{40,}`,
  String.raw`lin_api_[A-Za-z0-9]{30,}`,
  String.raw`pypi-[A-Za-z0-9_-]{50,}`,
  String.raw`dop_v1_[a-f0-9]{64}`,
  String.raw`sntrys_[A-Za-z0-9+/=_-]{40,}`,
  String.raw`rnd_[A-Za-z0-9]{20,}`,
  String.raw`nfp_[A-Za-z0-9]{20,}`,
  String.raw`r8_[A-Za-z0-9]{30,}`,
  String.raw`pplx-[A-Za-z0-9]{30,}`,
  String.raw`tvly-[A-Za-z0-9_-]{24,}`,
  String.raw`pscale_(?:tkn|pw|oauth)_[A-Za-z0-9_-]{30,}`,
  String.raw`vercel_blob_rw_[A-Za-z0-9_-]{20,}`,
  String.raw`[MNO](?=[A-Za-z_-]{0,26}\d)[A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}`,
  String.raw`(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp\d{3})[ \t]+AAAA[A-Za-z0-9+/]{40,}={0,3}`,
].join('|')

// A key hard-wrapped by a terminal: the rest sits alone on the next line.
const WRAPPED_TAIL = String.raw`(?:[ \t]*\r?\n[ \t]*(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{8,}(?=[ \t]*(?:\r?\n|$)))?`

const WORDS = SECRET_WORDS.join('|')
const SECRET_NAME = String.raw`[A-Za-z0-9_.-]{0,40}?(?:${WORDS})s?[A-Za-z0-9_-]{0,40}`

const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`
const STREET_SUFFIX =
  'Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy|Alley|Trail|Loop|Path|Run|Cove|Crossing|Row|Walk|Square'
// Suffixes that are also everyday words ("2 other ways to run") only count when capitalized.
const STREET_SUFFIX_ANYCASE =
  'Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Terrace|Parkway|Pkwy|Highway|Hwy'
const DIRECTION = 'NE|NW|SE|SW|N|S|E|W|North|South|East|West'
// A literal `\n` / `\r` (double-encoded text) ends a value only when what follows
// starts a new line of its own (another `\n`, `NEXT_VAR=`, `# comment`, closing
// quote, end); otherwise backslashes are part of the secret. Look only one
// escape ahead: a repeated `(?:\\[nr])*` here re-scanned the whole run at every
// `\n` and went quadratic.
const NEXT_LINE = String.raw`(?:\\[nr]|[A-Za-z_][\w.-]*[ \t]*[=:]|#|export\b|["'\x60]|$)`
const esc = (stop: string) => String.raw`\\(?:[nr](?!${NEXT_LINE})|[^nrt${stop}"'\s])`
const VALUE = String.raw`(?:[^\s"'\x60,;(){}\[\]<>.\\]|${esc('')})`
// `#` starts a comment only at the start of a value (it can't follow whitespace inside one).
const ENV_VALUE = String.raw`(?!#)(?:[^\s"'\\]|${esc('')})+`

// `"x" | 'x' | \"x\"` in group (n, n+1), else an unquoted env value in group n+2.
const envValue = (n: number) => String.raw`(?:(${Q})${quotedBody(n, 0)}${backref(n)}|(${ENV_VALUE}))`
const envPrefix = (n: number) => (g: string[]) => g[n - 1] + (g[n] ?? '')
const envSecret = (n: number) => (g: string[]) => or(g[n + 1], g[n + 2])
const envSuffix = (n: number) => (g: string[]) => g[n] ?? ''

// A token wrapped by a terminal or double-encoded: one real or literal line break after a dot.
const JWT_BREAK = String.raw`(?:\r?\n[ \t]*|\\[nr][ \t]*)?`

export const RULES: Rule[] = [
  {
    category: 'private_key',
    re: /-----BEGIN[A-Z0-9 ]{0,30} PRIVATE KEY(?: BLOCK)?-----(?:(?:(?!-----BEGIN)[\s\S]){0,32768}?-----END[A-Z0-9 ]{0,30} PRIVATE KEY(?: BLOCK)?-----|[A-Za-z0-9+/=\s\\]*)/g,
  },
  {
    // Also covers postgres://user:password@host connection strings. The
    // password may contain `@`, `/` or `:`, so it runs to the last `@` (any
    // host, including `[::1]`). A port followed by `/@scope` is not a password.
    category: 'url_credentials',
    re: /\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s:/[\]"'<>]+:(?!\d{1,5}(?:\/[^\s"'<>@]*)?\/@)(?:(?!:\/\/)[^\s"'<>]){1,4096}(?=@)/gi,
    prefix: (g) => g[1],
  },
  {
    category: 'jwt',
    re: new RegExp(String.raw`${after('[\\w-]')}eyJ[\w-]{10,}\.${JWT_BREAK}[\w-]{10,}\.${JWT_BREAK}[\w-]{10,}(?![\w-])`, 'g'),
  },
  {
    category: 'api_key',
    re: new RegExp(
      String.raw`${after('[A-Za-z0-9_-]')}(?:${VENDOR_KEYS})(?![A-Za-z0-9_-])${WRAPPED_TAIL}`,
      'g',
    ),
  },
  {
    // Telegram bot token, also inside `api.telegram.org/bot<token>/`.
    category: 'api_key',
    re: new RegExp(String.raw`(?:(?<=\bbot)|${after('[\\w:-]')})\d{8,10}:AA[A-Za-z0-9_-]{33}(?![\w-])`, 'g'),
  },
  {
    category: 'webhook',
    re: new RegExp(
      String.raw`(hooks\.slack\.com/(?:services|workflows|triggers)/|discord(?:app)?\.com/api/webhooks/)[A-Za-z0-9/_-]{20,}`,
      'gi',
    ),
    prefix: (g) => g[1],
  },
  {
    category: 'aws_secret',
    re: new RegExp(
      String.raw`((?:aws_secret_access_key|aws_session_token|secret_access_key|secretAccessKey)(?:${Q})?[ \t]*[:=][ \t]*(?:${Q})?)[A-Za-z0-9/+=]{16,}`,
      'gi',
    ),
    prefix: (g) => g[1],
  },
  {
    category: 'bearer_token',
    re: new RegExp(
      String.raw`(Authorization(?:${Q})?[ \t]*[:=][ \t]*(?:${Q})?(?:Bearer|Basic|Token|Bot|Digest)[ \t]+)[A-Za-z0-9._~+/=-]{6,}`,
      'gi',
    ),
    prefix: (g) => g[1],
  },
  {
    // Scheme-less `Authorization: <token>`; must contain a digit.
    category: 'bearer_token',
    re: new RegExp(
      String.raw`(Authorization(?:${Q})?[ \t]*[:=][ \t]*(?:${Q})?)(?!(?:Bearer|Basic|Token|Bot|Digest)[ \t])(?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{8,}`,
      'gi',
    ),
    prefix: (g) => g[1],
  },
  {
    category: 'bearer_token',
    re: /\b(Bearer[ \t]+)(?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{16,}/gi,
    prefix: (g) => g[1],
  },
  {
    category: 'cookie',
    re: new RegExp(
      String.raw`(${after('[\\w.-]')}(?:Set-)?Cookie(?:${Q})?[ \t]*:[ \t]*)(?=[^\s=;"'\\]{1,128}=)([^\n"'\\]{6,})`,
      'gi',
    ),
    prefix: (g) => g[1],
    secret: (g) => g[2],
  },
  {
    category: 'url_param',
    re: new RegExp(
      String.raw`((?:[?&#]|&amp;|\\u0026)(?:access_token|refresh_token|id_token|token|api_key|apikey|key|client_secret|secret|sig|signature|password|passwd|pwd|code|auth|jwt|private_token|session_token|auth_token|x-amz-signature|x-amz-credential|x-amz-security-token)=)((?:[^&#\s"'<>\\]|${esc('u')})+)`,
      'gi',
    ),
    prefix: (g) => g[1],
    secret: (g) => g[2],
  },
  {
    // .netrc: `machine h login u password p`, on one line or several.
    category: 'secret',
    re: new RegExp(
      String.raw`(\b(?:machine|login)[ \t]+\S{1,256}\s+(?:password|passwd)[ \t]+)(\S+)`,
      'g',
    ),
    prefix: (g) => g[1],
    secret: (g) => g[2],
  },
  {
    // CLI flags: `--password hunter`, `--api-key 'x y'`. Values under six
    // characters are left so prose like "the --token flag" survives.
    category: 'secret',
    re: new RegExp(
      String.raw`(${after('[\\w-]')}--?(?:[A-Za-z0-9]+-)*(?:password|passwd|passphrase|token|secret|api-key|apikey|access-key|secret-key|auth-token|client-secret)(?:[ \t]+|=))(?![-$<|(\[{])(?!(?:true|false|stdin)\b)(?:(["'])${quotedBody(2, 1)}\2|((?:[^\s"'\\]|${esc('')}){6,}))`,
      'g',
    ),
    prefix: envPrefix(2),
    secret: envSecret(2),
    suffix: envSuffix(2),
    accept: (s, g) => numericOk(s, g[1]),
  },
  {
    // `curl -u user:pass`, `mysql -uroot -pPASS`, `sshpass -p PASS`, `docker login -u n -p PASS`.
    // A user that is a uid (`-u 1000:1000`) or repeats itself (`-u node:node`) is not a login.
    category: 'secret',
    re: new RegExp(
      String.raw`(${after('[\\w-]')}(?:--user[ \t=]+|-u[ \t]+)(?:\[REDACTED:[a-z_]+\]|[^\s:"'\[\]\\]{1,64}):(?!//))(?:(["'])${quotedBody(2, 4)}\2|((?:[^\s"'\\]|${esc('')}){4,}))`,
      'g',
    ),
    prefix: envPrefix(2),
    secret: envSecret(2),
    suffix: envSuffix(2),
    accept: (s, g) => !/^\d+$/.test(s) && g[1].split(/[ \t=]+/).pop()?.split(':')[0] !== s,
  },
  {
    category: 'secret',
    re: new RegExp(
      String.raw`(${after('[\\w-]')}(?:\b(?:mysql|mysqldump|mysqladmin|mariadb)\w*\b[^\n]{0,120}?[ \t]-p(?=\S)|\bsshpass[ \t]+-p[ \t]*|\b(?:docker|podman)[ \t]+login\b[^\n]{0,120}?[ \t]-p[ \t]+))(?:(["'])${quotedBody(2, 1)}\2|((?:[^\s"'\;|&]|${esc('')}){3,}))`,
      'g',
    ),
    prefix: envPrefix(2),
    secret: envSecret(2),
    suffix: envSuffix(2),
  },
  {
    // Env style: UPPER_SNAKE name, no spaces around `=`. Aggressive on value.
    category: 'secret',
    re: new RegExp(
      String.raw`${after('[A-Za-z0-9_]')}([A-Z0-9_]{0,60}?(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIAL)S?[A-Z0-9_]{0,40}=|[A-Z0-9_]{0,60}_(?:PASS|AUTH|PAT)=)(?!(?:true|false)(?![^\s"'#\\]))${envValue(2)}`,
      'g',
    ),
    prefix: envPrefix(2),
    secret: envSecret(2),
    suffix: envSuffix(2),
    accept: (s, g) => !/^\d{1,6}$/.test(s) || !isCountName(g[1]),
  },
  {
    // `export name=value` with any casing.
    category: 'secret',
    re: new RegExp(
      String.raw`(${after('\\w')}export[ \t]+[A-Za-z0-9_]*(?:${WORDS}|pass|auth)[A-Za-z0-9_]*=)(?!(?:true|false)(?![^\s"'#\\]))${envValue(2)}`,
      'gi',
    ),
    prefix: envPrefix(2),
    secret: envSecret(2),
    suffix: envSuffix(2),
    accept: (s, g) => !/^\d{1,6}$/.test(s) || !isCountName(g[1]),
  },
  {
    // Quoted value in JSON / JS / YAML: `"password": "..."`, `apiKey = 'a b'`,
    // `\"token\": \"...\"`. Spaces and the other quote char are part of the value.
    category: 'secret',
    re: new RegExp(
      String.raw`(${after('[\\w.-]')}(\\{0,3}["']?)(?!key\\{0,3}["'\s:=])(?:[A-Za-z0-9_.-]{0,40}?(?:${WORDS})s?[A-Za-z0-9_.-]{0,40}|pass)\2[ \t]*[:=][ \t]*)(\\{0,3}["'\x60])${quotedBody(3, 4)}\3`,
      'gi',
    ),
    prefix: (g) => g[1] + g[3],
    secret: (g) => g[4],
    suffix: (g) => g[3],
  },
  {
    // Hard-coded fallback for a secret-named lookup: `env["X_KEY"] ?? "..."`,
    // `process.env.TOKEN || '...'`, `os.environ.get("API_KEY", "...")`.
    category: 'secret',
    re: new RegExp(
      String.raw`((?:\b(?:get|getenv|fetch)\([ \t]*${Q}${SECRET_NAME}${Q}[ \t]*,|${after('[\\w.-]')}${SECRET_NAME}(?:${Q})?[\])]?[ \t]*(?:\?\?|\|\|))[ \t]*)(${Q}|\x60)${quotedBody(2, 8)}\2`,
      'gi',
    ),
    prefix: (g) => g[1] + g[2],
    secret: (g) => g[3],
    suffix: (g) => g[2],
    accept: (s) => ((/\d/.test(s) && /[A-Za-z]/.test(s)) || shannon(s) >= 3.5),
  },
  {
    // Bare `key` is everywhere in code (`key="item-1"`), so only random-looking values.
    category: 'secret',
    re: new RegExp(
      String.raw`(${after('[\\w.-]')}(\\{0,3}["']?)key\2[ \t]*[:=][ \t]*(\\{0,3}["'\x60]))([A-Za-z0-9+/_.=-]{16,})(?=\3)`,
      'g',
    ),
    prefix: (g) => g[1],
    secret: (g) => g[4],
    accept: (s) => /\d/.test(s) && /[A-Za-z]/.test(s) && shannon(s) >= 3.5,
  },
  {
    // npm `_auth=` and docker `"auth": "<base64 user:pass>"`.
    category: 'secret',
    re: new RegExp(
      String.raw`(${after('[\\w.-]')}(\\{0,3}["']?)_?auth\2[ \t]*[:=][ \t]*(?:${Q})?)([A-Za-z0-9+/]{8,}={0,2})(?![A-Za-z0-9+/=_.(\[-])`,
      'gi',
    ),
    prefix: (g) => g[1],
    secret: (g) => g[3],
    accept: (s) => (/\d/.test(s) || s.endsWith('=')) && /[A-Za-z]/.test(s),
  },
  {
    // Unquoted value in code / YAML / INI. Must mix letters and digits (or be a
    // numeric password/PIN) and not be a call or index (`getToken()`, `keys[0]`).
    // A dotted run is one value: `env.KEY` has no digit and stays, while
    // `Tr0ub4dor.final` is redacted whole. Captures sit in look-aheads so they
    // are atomic, and every start consumes its run, so this stays linear.
    category: 'secret',
    re: new RegExp(
      String.raw`${after('[\\w.-]')}((?:[A-Za-z0-9_.-]{0,40}?(?:${WORDS})s?[A-Za-z0-9_-]{0,40}|pass)[ \t]*[:=][ \t]*)(?=(${VALUE}+))\2(?=((?:\.${VALUE}+)*))\3(?=([(\[]?))`,
      'gi',
    ),
    prefix: (g) => g[1],
    secret: (g) => g[2] + g[3],
    accept: (s, g) =>
      !g[4] && (/^\d+$/.test(s) ? numericOk(s, g[1]) : s.length >= 6 && /\d/.test(s) && /[A-Za-z]/.test(s)),
  },
  {
    // Spoken: `the password is hunter2xyz`. Needs a digit or symbol so "password is required" survives.
    category: 'secret',
    re: /(\b(?:password|passwd|passphrase|pwd)[ \t]+(?:is|was)[ \t]+)([^\s"'`,;()<>\[\]]{4,64})/gi,
    prefix: (g) => g[1],
    secret: (g) => g[2],
    accept: (s) => /[\d!@#$%^&*_+=~/\\-]/.test(s) && !/^\d{1,3}$/.test(s),
  },
  {
    // `password: correct horse battery`: a two-to-five word passphrase after a colon.
    category: 'secret',
    re: /(\b(?:password|passwd|passphrase)[ \t]*:[ \t]+)([A-Za-z]{3,16}(?:[ \t]+[A-Za-z]{3,16}){1,4})(?![\w-])/gi,
    prefix: (g) => g[1],
    secret: (g) => g[2],
    accept: (s) => !/^(?:the|a|an|is|are|must|should|required|enter|your|for|to|and|or|not|field|hash|reset|policy|manager|input|here|will|can|was|has|if|in|of|on|with|that|this|when|you|please|use|set|change|cannot|invalid|incorrect|wrong|too|at|be|it|no|yes|only)\b/i.test(s),
  },
  {
    category: 'email',
    re: /(?<![\p{L}\p{N}._%+-])(?!git@)[\p{L}\p{N}._%+-]{1,64}(?:@|%40|&#0*64;|&#x0*40;)(?!\d+x\.)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/gu,
  },
  {
    category: 'ssn',
    re: /(?<![\w.-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/g,
  },
  {
    // 13-19 digits in groups (4-4-4-n or Amex 4-6-5), Luhn-valid only.
    category: 'card',
    re: /(?<![\w.-])(?<!\d[ -])(?:\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{1,7}|\d{4}[ -]\d{6}[ -]\d{4,5})(?![\w-]|[ -]\d)/g,
    accept: (s) => {
      const d = s.replace(/\D/g, '')
      if (d.length < 13 || d.length > 19) return false
      let sum = 0
      for (let i = 0; i < d.length; i++) {
        let n = +d[d.length - 1 - i]
        if (i % 2) {
          n *= 2
          if (n > 9) n -= 9
        }
        sum += n
      }
      return sum % 10 === 0
    },
  },
  {
    category: 'phone',
    re: new RegExp(
      String.raw`(?:(?<![\w.:/+@#-])|(?<=\\[nrt])|(?<=\b(?:${['tel', 'phone', 'mobile', 'cell', 'fax', 'sms', 'whatsapp'].map(ci).join('|')}):[ \t]{0,2}))(?:(?:\+1[ .-]?|1[ .-])?(?:\([2-9]\d{2}\)[ ]?|[2-9]\d{2}[ .-])\d{3}[ .-]\d{4}|\+1[2-9]\d{9}|[2-9]\d{2}[2-9]\d{6})(?![\w-]|[.:]\d)`,
      'g',
    ),
  },
  {
    category: 'address',
    re: new RegExp(
      String.raw`(?:(?<![\w.-])|(?<=\\[nrt]))\d{1,6}[ \t]+(?:(?:${DIRECTION})\.?[ \t]+)?` +
        // Capitalized names with any suffix, or any casing (`123 main street`, `123 MAIN ST`) with unambiguous suffixes.
        String.raw`(?:(?:[A-Z][a-z]+|\d{1,3}(?:st|nd|rd|th))(?:[ \t]+[A-Z][a-z]+){0,3}[ \t]+(?:${STREET_SUFFIX})\b` +
        String.raw`|(?:[A-Za-z]{2,}|\d{1,3}(?:st|nd|rd|th))(?:[ \t]+[A-Za-z]{2,}){0,2}[ \t]+(?:${STREET_SUFFIX_ANYCASE.split('|').map(ci).join('|')})(?![\w]))` +
        String.raw`(?:[ \t]+(?:NE|NW|SE|SW|N|S|E|W)\b)?` +
        String.raw`(?:,?[ \t]+(?:Apt|Apartment|Suite|Ste|Unit|Fl|Floor)\.?[ \t]*[A-Za-z0-9-]+|,?[ \t]*#[ \t]*[A-Za-z0-9-]+)?` +
        String.raw`(?:,[ \t]*[A-Z][a-zA-Z]+(?:[ \t]+[A-Z][a-zA-Z]+){0,2})?` +
        String.raw`(?:,?[ \t]+[A-Z]{2}\b)?` +
        String.raw`(?:,?[ \t]+\d{5}(?:-\d{4})?\b)?`,
      'g',
    ),
  },
  {
    // `Route 9`, `County Road 12`, `State Hwy 101`. "Route 53" the AWS service is an accepted over-redaction.
    category: 'address',
    re: /(?<![\w.-])(?:(?:County|State|Farm to Market|FM)[ \t]+(?:Road|Rd|Route|Rte|Highway|Hwy)|Route|Rte\.?|Highway|Hwy)[ \t]+\d{1,4}[A-Z]?(?![\w-])/g,
  },
  {
    category: 'address',
    re: /(?<![\w.-])P\.?[ \t]?O\.?[ \t]+Box[ \t]+\d{1,7}\b/gi,
  },
  {
    // Private IPv4 ranges (10/8, 172.16/12, 192.168/16, Tailscale 100.64/10) and internal host suffixes.
    category: 'network',
    re: new RegExp(
      String.raw`(?<![\w.-])(?:(?:10(?:\.${OCTET}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.${OCTET}){2}|192\.168(?:\.${OCTET}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.${OCTET}){2})(?![\w-]|\.\d)|(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.){1,6}(?:ts\.net|local|internal|lan)(?![\w-]|\.[\w(]|\())`,
      'g',
    ),
    accept: (s) => !/^(?:this|self|window|process|ctx|req|res|config|state|props|options|opts|args|data|obj|result|node|el|ref|cfg|env)\./i.test(s),
  },
  {
    // A long token-ish string within 30 chars after a secret-ish word. The
    // `(?![a-z_]{0,40}\])` stops words inside our own placeholders from triggering.
    category: 'high_entropy',
    re: new RegExp(
      String.raw`((?<![a-z])(?:${WORDS}|auth|signature|sig)s?(?![a-z])(?![a-z_]{0,40}\])[^\n]{0,30}?)(?<![A-Za-z0-9+/=_-])([A-Za-z0-9+/_-]{32,}={0,2})(?![A-Za-z0-9+/=_-])`,
      'gi',
    ),
    prefix: (g) => g[1],
    secret: (g) => g[2],
    accept: (s) => /\d/.test(s) && /[A-Za-z]/.test(s) && shannon(s) >= 3,
  },
]
