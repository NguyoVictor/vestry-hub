import { useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { Helmet } from "react-helmet-async"

// ─── EDIT THESE ──────────────────────────────────────────────────────────────
const SUPPORT_EMAIL = "victornguyodev@gmail.com"
const REPLY_TIME = "1 to 2 working days"

// ─── THEME (same tokens as the landing page) ─────────────────────────────────
const SITE_BG = "#F5F4F1"
const PRIMARY = "hsl(261, 66%, 33%)"
const PRIMARY_HV = "hsl(261, 66%, 42%)"

// ─── CONTENT ─────────────────────────────────────────────────────────────────
const CATEGORIES = [
  "Getting started",
  "Members and giving",
  "Messaging",
  "Graphics and integrations",
  "Account and privacy",
] as const

type Category = (typeof CATEGORIES)[number]
type Faq = { id: string; cat: Category; q: string; a: string }

const FAQS: Faq[] = [
  {
    id: "setup",
    cat: "Getting started",
    q: "How do I set up my church?",
    a: "Create an account, then add your church details, invite your staff and share your church access code with members. You can set up in a few minutes and fill in the rest as you go.",
  },
  {
    id: "free",
    cat: "Getting started",
    q: "Is there a free plan?",
    a: "Yes. The Starter plan is free for up to 100 members. Paid plans add things like M-Pesa online giving, AI tools and more branches. See the Pricing section on the home page for current details.",
  },
  {
    id: "join",
    cat: "Getting started",
    q: "How do members join?",
    a: "Members open the Member Portal and sign in with their email and your church access code. Share the code from your admin dashboard, in person or over WhatsApp.",
  },
  {
    id: "mpesa",
    cat: "Members and giving",
    q: "How does M-Pesa giving work?",
    a: "A member chooses an amount and category, and Vestry Hub sends an M-Pesa prompt to their phone. They enter their PIN to confirm, and the gift is recorded against your church.",
  },
  {
    id: "missing-gift",
    cat: "Members and giving",
    q: "A member paid, but I can't see the gift. What now?",
    a: "Wait a minute or two and refresh the giving page. If it still doesn't appear, email us the M-Pesa confirmation code, the amount and the time, and we'll trace it.",
  },
  {
    id: "roles",
    cat: "Members and giving",
    q: "Can different staff see different things?",
    a: "Yes. Admins can give each staff member a role, so people only see the parts of Vestry Hub they need, such as finance, members or communications.",
  },
  {
    id: "sms",
    cat: "Messaging",
    q: "How does SMS work?",
    a: "Each church buys its own SMS credits and registers its own sender ID, so messages arrive under your church's name. Top up your balance before sending to a large group.",
  },
  {
    id: "sender-id",
    cat: "Messaging",
    q: "Why is my sender ID not working yet?",
    a: "New sender IDs need approval from the mobile networks, which can take several days. Until it's approved, messages may go out under a default sender or be limited.",
  },
  {
    id: "canva",
    cat: "Graphics and integrations",
    q: "How do I connect Canva?",
    a: "Open Media & Content, then Graphics Studio, and choose Connect Canva Account. Sign in to Canva and approve access. When you finish a design, use the return link to come back to Vestry Hub.",
  },
  {
    id: "canva-plan",
    cat: "Graphics and integrations",
    q: "Do I need a paid Canva plan?",
    a: "You need a Canva account to create designs. Brand templates only work if your Canva plan includes them. Everything else works without one.",
  },
  {
    id: "canva-disconnect",
    cat: "Graphics and integrations",
    q: "How do I disconnect Canva?",
    a: "In the Graphics Studio, choose Disconnect Canva. This removes the connection stored in Vestry Hub. Your designs stay in your Canva account.",
  },
  {
    id: "password",
    cat: "Account and privacy",
    q: "I forgot my password.",
    a: "Use Forgot password on the sign-in page and we'll email you a reset link. If the email doesn't arrive, check your spam folder, then contact us with your church name.",
  },
  {
    id: "data",
    cat: "Account and privacy",
    q: "Who can see my church's data?",
    a: "Only people you give access to. Each church's data is kept separate from other churches, and you control which staff roles can see what.",
  },
  {
    id: "delete",
    cat: "Account and privacy",
    q: "How do I close my account or delete my data?",
    a: "Email us from the address on your admin account and tell us what you'd like removed. We'll confirm before deleting anything.",
  },
]

// ─── ACCORDION ITEM ──────────────────────────────────────────────────────────
function FaqItem({ faq, open, onToggle }: { faq: Faq; open: boolean; onToggle: () => void }) {
  return (
    <div className="border-t border-black/15">
      <h3>
        <button
          type="button"
          id={`${faq.id}-btn`}
          aria-expanded={open}
          aria-controls={`${faq.id}-panel`}
          onClick={onToggle}
          className="group flex w-full items-start justify-between gap-6 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-violet-800/60"
        >
          <span className="text-[15px] font-medium leading-snug" style={{ color: PRIMARY }}>
            {faq.q}
          </span>
          <span
            aria-hidden="true"
            className="relative mt-1.5 block h-3 w-3 shrink-0"
            style={{ color: PRIMARY }}
          >
            <span className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-current" />
            <span
              className="absolute bottom-0 left-1/2 top-0 w-px bg-current transition-transform duration-300 motion-reduce:transition-none"
              style={{ transform: `translateX(-50%) scaleY(${open ? 0 : 1})` }}
            />
          </span>
        </button>
      </h3>
      <div
        id={`${faq.id}-panel`}
        role="region"
        aria-labelledby={`${faq.id}-btn`}
        className="grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        <div
          className="overflow-hidden"
          style={{
            visibility: open ? "visible" : "hidden",
            transition: `visibility 0s linear ${open ? "0ms" : "300ms"}`,
          }}
        >
          <p className="max-w-prose pb-5 pr-8 text-sm leading-relaxed text-black/60">{faq.a}</p>
        </div>
      </div>
    </div>
  )
}

// ─── PAGE ────────────────────────────────────────────────────────────────────
export default function Support() {
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState<Category | "All">("All")
  const [openIds, setOpenIds] = useState<Set<string>>(new Set([FAQS[0].id]))
  const inputRef = useRef<HTMLInputElement>(null)

  // Press "/" anywhere to jump to search
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
      if (e.key === "/" && !typing) {
        e.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    return FAQS.filter(
      (f) =>
        (category === "All" || f.cat === category) &&
        (q === "" || f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q))
    )
  }, [query, category])

  const left = results.filter((_, i) => i % 2 === 0)
  const right = results.filter((_, i) => i % 2 === 1)

  function toggle(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Vestry Hub support")}`

  return (
    <>
      <Helmet>
        <title>Help & Support | Vestry Hub</title>
        <meta
          name="description"
          content="Answers to common questions about setting up your church, M-Pesa giving, SMS, Canva and your account on Vestry Hub, plus how to contact support."
        />
        <link rel="canonical" href="https://vestryhub.com/support" />
      </Helmet>

      <div
        className="min-h-screen font-sans text-[#111] antialiased"
        style={{ background: SITE_BG }}
      >
        {/* Top bar */}
        <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5 md:px-12">
          <Link
            to="/"
            className="font-mono text-[11px] uppercase tracking-[0.25em] text-black/70"
          >
            VESTRY HUB
          </Link>
          <Link to="/" className="text-xs tracking-wide text-black/50 transition-colors hover:text-black">
            Back to home
          </Link>
        </header>

        <main>
          {/* Hero panel with grid */}
          <section className="mx-auto max-w-6xl px-6 md:px-12">
            <div className="relative overflow-hidden border border-black/10 px-6 py-14 md:px-12 md:py-20">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage:
                    "linear-gradient(to right, rgba(76,29,149,0.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(76,29,149,0.07) 1px, transparent 1px)",
                  backgroundSize: "32px 32px",
                  WebkitMaskImage: "linear-gradient(to bottom, black 55%, transparent 100%)",
                  maskImage: "linear-gradient(to bottom, black 55%, transparent 100%)",
                }}
              />
              <div className="relative">
                <span className="inline-flex items-center rounded-full border border-black/10 bg-white/70 px-3 py-1 text-[11px] tracking-wide text-black/50">
                  Help centre
                </span>
                <h1
                  className="mt-5 max-w-3xl text-5xl font-light leading-[1.05] tracking-tight md:text-7xl"
                  style={{ color: PRIMARY, fontFamily: '"Plus Jakarta Sans", sans-serif' }}
                >
                  How can we help?
                </h1>
                <p className="mt-5 max-w-md text-sm leading-relaxed text-black/55 md:text-base">
                  Quick answers for church admins and members. Can't find yours? Email us and a real person will reply.
                </p>

                <label className="relative mt-8 block max-w-md">
                  <span className="sr-only">Search help articles</span>
                  <svg
                    aria-hidden="true"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-black/35"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    ref={inputRef}
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search for an answer"
                    className="w-full rounded-full border border-black/15 bg-white/80 py-3 pl-11 pr-12 text-sm text-black/80 outline-none transition-shadow placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-violet-800/60"
                  />
                  <kbd
                    aria-hidden="true"
                    className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 rounded border border-black/15 px-1.5 text-[11px] text-black/35"
                  >
                    /
                  </kbd>
                </label>
              </div>
            </div>
          </section>

          {/* Filters + results */}
          <section className="mx-auto max-w-6xl px-6 py-12 md:px-12 md:py-16">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by topic">
              {(["All", ...CATEGORIES] as const).map((c) => {
                const active = category === c
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(c)}
                    className="rounded-full border px-4 py-1.5 text-xs tracking-wide outline-none transition-colors focus-visible:ring-2 focus-visible:ring-violet-800/60"
                    style={
                      active
                        ? { background: PRIMARY, borderColor: PRIMARY, color: "#fff" }
                        : { borderColor: "rgba(0,0,0,0.12)", color: "rgba(0,0,0,0.55)", background: "rgba(255,255,255,0.6)" }
                    }
                  >
                    {c}
                  </button>
                )
              })}
            </div>

            <p aria-live="polite" className="mt-6 text-xs text-black/40">
              {results.length === 1 ? "1 answer" : `${results.length} answers`}
              {query.trim() ? ` for “${query.trim()}”` : ""}
            </p>

            {results.length > 0 ? (
              <div className="mt-4 grid grid-cols-1 gap-x-14 md:grid-cols-2">
                <div>
                  {left.map((f) => (
                    <FaqItem key={f.id} faq={f} open={openIds.has(f.id)} onToggle={() => toggle(f.id)} />
                  ))}
                </div>
                <div>
                  {right.map((f) => (
                    <FaqItem key={f.id} faq={f} open={openIds.has(f.id)} onToggle={() => toggle(f.id)} />
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-6 border-t border-black/15 pt-10">
                <p className="text-lg font-light">Nothing matches that search.</p>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-black/55">
                  Try a shorter word, such as “sms” or “canva”, or email us and we'll reply within {REPLY_TIME}.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("")
                    setCategory("All")
                  }}
                  className="mt-5 rounded-xl border border-black/15 px-5 py-2.5 text-sm text-black/65 transition-colors hover:border-black/30 hover:text-black"
                >
                  Clear search
                </button>
              </div>
            )}
          </section>

          {/* Contact */}
          <section className="mx-auto max-w-6xl px-6 pb-20 md:px-12">
            <div className="grid gap-8 border border-black/10 bg-white/60 p-8 md:grid-cols-[1.4fr_1fr] md:items-center md:p-12">
              <div>
                <h2
                  className="text-3xl font-light leading-tight tracking-tight md:text-4xl"
                  style={{ fontFamily: '"Plus Jakarta Sans", sans-serif' }}
                >
                  Still stuck?
                </h2>
                <p className="mt-3 max-w-md text-sm leading-relaxed text-black/55">
                  Email us your church name and what you were trying to do. A screenshot helps. We reply within{" "}
                  {REPLY_TIME}.
                </p>
              </div>
              <div className="md:text-right">
                <a
                  href={mailto}
                  className="inline-flex items-center justify-center rounded-xl px-6 py-3 text-sm font-medium text-white tracking-wide transition-colors"
                  style={{ background: PRIMARY }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = PRIMARY_HV)}
                  onMouseLeave={(e) => (e.currentTarget.style.background = PRIMARY)}
                >
                  Email support
                </a>
                <p className="mt-3 text-xs text-black/40">{SUPPORT_EMAIL}</p>
              </div>
            </div>
          </section>
        </main>

        <footer className="border-t border-black/[0.06] px-6 py-8 md:px-12">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 text-xs text-black/30 md:flex-row md:items-center md:justify-between">
            <span>© 2026 Vestry Hub. All rights reserved.</span>
            <div className="flex gap-6">
              <Link to="/privacy" className="transition-colors hover:text-black/60">Privacy</Link>
              <Link to="/terms" className="transition-colors hover:text-black/60">Terms</Link>
              <Link to="/member/login" className="transition-colors hover:text-black/60">Member Portal</Link>
            </div>
          </div>
        </footer>
      </div>
    </>
  )
}