import Link from "next/link";
import { Logo } from "@/components/Logo";
import { LandingNav, LandingDemoCTA } from "@/components/LandingNav";

export default function LandingPage() {
  return (
    <div className="cv-landing">
      <header
        style={{
          padding: "20px 28px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Logo />
          <div className="cv-wordmark">Context Vault</div>
        </div>
        <LandingNav />
      </header>

      <section className="cv-landing-hero">
        <div className="cv-landing-eyebrow">Context Vault — open source · self-hostable</div>
        <h1 className="cv-landing-h1">The context platform for the agent-native enterprise.</h1>
        <p className="cv-landing-sub">
          Every artifact content-addressed. Every link typed. Every change provenance-tracked.
          Humans see a filesystem; agents see a typed graph over the same blobs.
        </p>
        <div className="cv-landing-ctas">
          <Link href="/sign-up" className="cv-btn cv-btn-primary" style={{ padding: "10px 18px", fontSize: 14 }}>
            Start free
          </Link>
          <LandingDemoCTA className="cv-btn" style={{ padding: "10px 18px", fontSize: 14 }} />
          <a
            href="https://github.com/metisos/contextsync-protocol"
            className="cv-btn cv-btn-ghost"
            style={{ padding: "10px 18px", fontSize: 14 }}
          >
            View on GitHub ↗
          </a>
        </div>
      </section>

      <section className="cv-landing-feature-grid">
        <div className="cv-landing-feature">
          <h3 className="cv-landing-feature-title">Filesystem + graph, one substrate</h3>
          <p className="cv-landing-feature-body">
            Save files like normal. Agents traverse a typed graph (cites, derives, supersedes,
            informed-by) over the same content-addressed blobs. No second source of truth.
          </p>
        </div>
        <div className="cv-landing-feature">
          <h3 className="cv-landing-feature-title">Provenance by construction</h3>
          <p className="cv-landing-feature-body">
            Every read and every write is an append-only row. Every artifact is versioned. When an
            auditor asks &ldquo;why did this happen?&rdquo;, the graph already knows.
          </p>
        </div>
        <div className="cv-landing-feature">
          <h3 className="cv-landing-feature-title">Operators — first-class agents</h3>
          <p className="cv-landing-feature-body">
            Compliance scanners, drafters, and bots run as registered actors with their own
            permissions and identity. Their writes carry their author_id, never the user&rsquo;s.
          </p>
        </div>
      </section>

      <footer className="cv-landing-foot">
        contextvault.metisos.co · Apache-2.0 · Built on the ContextSync open spec
      </footer>
    </div>
  );
}
