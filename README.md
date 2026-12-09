# Verity — AI text detector

A working AI-text detection web app: paste text, get an AI-likelihood score with sentence-level
highlighting and a breakdown of the signals behind it. Accounts, saved reports and an admin view
are included. Zero runtime dependencies — Node's built-in `http` and `crypto` only.

## What the accuracy actually is

The score comes from a logistic regression **fitted on 35,584 labelled documents**, not hand-tuned
weights. Every number below is measured on data the model never saw during fitting.

| Measure | Result |
| --- | --- |
| Held-out AUC (in-dataset, 3,523 docs) | **0.911** |
| Held-out AUC (bundled fixture, 301 docs) | **0.927** |
| At the strict "Likely AI" band (score ≥ 79) | catches **72%** of AI text, flags **10%** of human text |
| At the loose band (score ≥ 61) | catches **89%** of AI text, flags **19%** of human text |
| Mean score, AI documents | 84 |
| Mean score, human documents | 33 |
| 32-word tweets (out of domain, 327 docs) | **AUC 0.491 — chance.** See limits. |

**Full accuracy does not exist.** No detector — this one, Turnitin's, or anyone's — can tell you
with certainty who wrote a text. Two numbers above are the ones that matter in practice: at the
strict band, one in ten genuinely human documents is still flagged as AI, and four in ten AI
documents slip through. If you are judging a person on this output, that 10% is the risk you are
taking.

### Where it fails

- **Short text.** Measured on 327 tweets averaging 32 words, AUC was 0.491 — indistinguishable from
  guessing. Below ~100 words the engine says so and refuses to give a confident verdict.
- **Formal and non-native writing.** Academic prose, translated text and writing by non-native
  English speakers share surface features with generated text. This is the classic false-positive
  trap that all detectors fall into.
- **In-domain only.** The training data is HC3: human answers from Reddit/Wikipedia/expert forums
  paired with ChatGPT answers to the same question. Cross-domain transfer is **not** validated
  beyond the tweet test above, which failed. Treat in-domain numbers as an upper bound.
- **Edited AI text.** Text generated and then rewritten by a person sits between the classes and
  scores unpredictably.
- **One model family, one era.** The AI class is ChatGPT (2022). Newer models write differently.

---

## Quick start

```bash
npm start          # http://localhost:3000
npm test           # 30 tests, including the held-out accuracy check
npm run calibrate  # prints every feature and score for the sample texts
```

No install step is needed — there are no dependencies. Node 18 or newer.

The **first account you create becomes the admin**, so sign up before sharing the URL. To control
which address is admin instead, set `ADMIN_EMAIL` before the first signup.

## Pages

| Page | Purpose |
| --- | --- |
| `/` | Paste text, get a score, sentence highlighting, signal breakdown. Analysis runs in the browser. |
| `/signup`, `/login` | Accounts. Passwords hashed with scrypt (N=16384), sessions in HttpOnly cookies. |
| `/dashboard` | Your saved reports: score, verdict, word count, full text and stored signal breakdown. |
| `/admin` | Usage stats, user list (suspend / restore / delete), recent activity log. |

Guests can analyse text without an account; saving a report requires signup.

## How the score is produced

`src/detector.js` is shared byte-for-byte between the browser and the server: the browser runs it
locally so text never leaves the machine, and the server re-runs it when you save a report so a
stored score always matches the stored text.

Ten features are measured, each mapped onto a 0–1 "how AI-like is this property" scale with fixed
anchor points, then combined by a fitted logistic regression:

| Feature | Coefficient | Weight shown in UI |
| --- | --- | --- |
| Formulaic phrasing (~55 stock phrases) | +4.24 | 22% |
| Repeated word trigrams | +3.23 | 17% |
| Sentence-length variation | +2.34 | 12% |
| Repeated sentence openers | +2.14 | 11% |
| Heavy vocabulary (8+ letter words) | +1.97 | 10% |
| Vocabulary diversity (MATTR) | +1.85 | 9% |
| Discourse connectives | +1.43 | 7% |
| First-person density | +1.33 | 7% |
| Contractions | −0.76 | 4% |
| Questions asked | +0.22 | 1% |
| *Intercept* | −6.46 | — |

Score = 100 × sigmoid(intercept + Σ coefficient × sub-score). Bands are the measured ROC
operating points (0.79 and 0.61), not round numbers.

Two things worth noting, because they are what a real fit looks like:

- **Contractions came out negative.** Intuition says AI text avoids them; in this data, fewer
  contractions meant *more* human. The fit follows the data, not the intuition.
- **Features a short text cannot support** are imputed with the training-set mean rather than
  scored as zero, so a one-paragraph text is not punished for missing a paragraph-level feature.

Sentence-level highlighting re-scores each sentence on local features (length typicality, stock
phrases, connectives, vocabulary, presence of contractions or first person), with short sentences
down-weighted. It is a separate heuristic and is not calibrated against the document-level model.

### Reproducing the evaluation

The training pipeline is in `training/` and is not needed at runtime:

```bash
# 1. download HC3 (human answers vs ChatGPT answers), ~70 MB
mkdir -p data && for f in reddit_eli5 wiki_csai open_qa medicine finance; do
  curl -sL "https://huggingface.co/datasets/Hello-SimpleAI/HC3/resolve/main/$f.jsonl" -o data/hc3_$f.jsonl
done

python3 training/prep.py       # -> data/docs.jsonl  (35,584 docs, split by question to prevent leakage)
node   training/extract.js    # -> data/features.jsonl
python3 training/fit.py       # fits and prints AUC / recall / false-positive rate
python3 training/lmtest.py    # tests whether an n-gram LM signal adds anything (it did not)
```

Feature extraction runs in ~50 seconds for 35k documents. `npm test` then re-checks the fitted
model against the bundled 301-document fixture, so a future change that damages accuracy fails CI.

### What was tried and rejected

- **Paragraph formatting.** Words-per-paragraph and paragraph-length variation looked highly
  predictive — but 99.7% of the human answers were single-paragraph while 71% of ChatGPT answers
  were not. That is a formatting habit of one dataset, not a property of authorship. Dropped.
- **Raw type-token ratio and average word length.** Collinear with each other and partly with
  length; they inflated in-dataset AUC while cancelling out. Dropped in favour of MATTR.
- **A locally trained unigram language-model surprisal feature.** Theory says generated text is more
  predictable, and the data agreed (AI mean surprisal 9.77 vs human 10.25, univariate AUC 0.262
  inverted) — but adding it moved held-out AUC from 0.9111 to 0.9119. Not worth shipping a
  60,000-entry table for +0.001. A neural LM with real token log-probabilities would likely help
  much more; that needs an API key or a local model, which this build deliberately does not use.

## Deploying

### Vercel

The included `vercel.json` routes requests through a serverless function. Vercel's filesystem is
ephemeral, so the JSON store uses `/tmp` there; accounts and reports are not guaranteed to persist
across function instances or deployments. Use a persistent database for production data, or deploy
with Render/Docker/a VPS for the included file-based store.

### Render (recommended)

`render.yaml` is a ready blueprint. Two things to know:

- Persistent disk is a **paid** feature on Render. On the free plan the data file is wiped on every
  deploy and restart, so accounts and reports disappear. Use the Starter plan or point `DATA_FILE`
  at a mounted volume.
- Render terminates TLS in front of the app; `COOKIE_SECURE=true` is already set in the blueprint
  and cookies also auto-detect `X-Forwarded-Proto`.

```bash
# or by hand
render.com → New → Web Service → connect repo
Build: npm install      Start: npm start      Health check: /healthz
Env:   DATA_FILE=/var/data/app.json  ADMIN_EMAIL=you@example.com  COOKIE_SECURE=true
Disk:  mount /var/data, 1 GB
```

### Docker / any VPS

```bash
docker build -t verity .
docker run -p 3000:3000 -v verity-data:/data -e ADMIN_EMAIL=you@example.com verity
```

Or behind nginx/caddy with `pm2 start src/server.js`. Put TLS in front and keep `COOKIE_SECURE=true`.

### Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `3000` | |
| `DATA_FILE` | `./data/app.json` | Must be on a persistent volume in production. |
| `ADMIN_EMAIL` | — | That address gets the admin role on signup. |
| `COOKIE_SECURE` | auto | `true` / `false` to override `X-Forwarded-Proto` detection. |

## Data model

One JSON document (`data/app.json`), written atomically via temp file + rename:

```jsonc
{
  "users":    [{ "id", "email", "passwordHash", "role", "status", "createdAt", "lastLoginAt", "reportCount" }],
  "reports":  [{ "id", "userId", "title", "text", "score", "band", "confidence", "summary", "createdAt" }],
  "sessions": [{ "id", "tokenHash", "userId", "expiresAt", "ip", "userAgent" }],
  "activity": [{ "id", "type", "userId", "detail", "at" }]   // last 500 entries
}
```

JSON rather than SQLite because `better-sqlite3` needs a native build, which fails on some hosts
and breaks the "clone and `npm start`" promise. It is fine to a few thousand accounts on one
instance; the store is isolated in `src/store.js`, so swapping in Postgres touches nothing else.

## Security notes

- Passwords: scrypt with a per-user salt, constant-time comparison. Login does the same work for an
  unknown email as for a wrong password, so timing does not leak which emails exist.
- Sessions: 32-byte random token, only its SHA-256 stored; HttpOnly, SameSite=Lax, 14-day expiry.
- Writes are rejected when the `Origin` header does not match the host (cross-site request guard).
- Rate limits per IP: 8 signups and 12 logins per 10 minutes, 60 analyses per minute.
- Admins cannot suspend or delete their own account, and the last admin cannot be removed.
- Report reads are scoped by `userId` — another user gets a 404, not a 403.

## What this is not

- **Not Turnitin.** No plagiarism matching against a corpus, no institution accounts.
- No file upload yet (`.docx`/`.pdf`), no email verification or password reset, no 2FA.

Sensible next steps, in order: validate on a second corpus (news, academic essays, student work) to
measure real cross-domain accuracy → add a neural-LM perplexity feature → then `.docx`/`.pdf`
upload and Postgres.

## Project layout

```
src/detector.js   scoring engine + fitted model (browser + Node, one copy)
src/server.js     HTTP server, routes, sessions, rate limits
src/store.js      JSON persistence
src/auth.js       scrypt hashing, cookie helpers
public/           analyzer, login, dashboard, admin
test/             engine tests, held-out accuracy fixture, API tests, calibration harness
training/         dataset prep, feature extraction, model fitting (not needed at runtime)
```
