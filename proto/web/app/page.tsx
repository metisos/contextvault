import { Logo } from "@/components/Logo";
import { LandingNav, LandingDemoCTA } from "@/components/LandingNav";

export default function LandingPage() {
  return (
    <div className="cv-landing">
      <main className="cv-landing-frame">
        <header className="cv-landing-nav">
          <div className="cv-landing-nav-brand">
            <Logo size={30} />
            <div className="cv-landing-nav-wm">Context Vault</div>
          </div>
          <nav className="cv-landing-nav-links">
            <a href="#features">Product</a>
            <a href="https://github.com/metisos/contextsync-protocol" target="_blank" rel="noopener noreferrer">
              Spec
            </a>
            <a href="https://www.npmjs.com/package/contextvault-cli" target="_blank" rel="noopener noreferrer">
              CLI
            </a>
            <a href="https://www.npmjs.com/package/contextvault-daemon" target="_blank" rel="noopener noreferrer">
              Self-host
            </a>
          </nav>
          <LandingNav />
        </header>

        <section className="cv-landing-hero">
          <div>
            <div className="cv-landing-eyebrow">
              <span className="dot" /> Context Vault &nbsp;·&nbsp; v0.1.0 &nbsp;·&nbsp; Apache-2.0
            </div>
            <h1 className="cv-landing-h1">
              The context layer
              <br />
              for the <em>agent-native</em> enterprise.
            </h1>
            <p className="cv-landing-lede">
              One source of truth for the documents your team writes and the
              context your agents read. Every change is versioned and
              attributed; every link is typed. Humans see a familiar filesystem;
              agents query the same files as a typed graph.
            </p>
            <div className="cv-landing-actions">
              <LandingDemoCTA className="cv-landing-btn-primary" />
              <a
                href="https://github.com/metisos/contextsync-protocol"
                target="_blank"
                rel="noopener noreferrer"
                className="cv-landing-btn-secondary"
              >
                Read the open spec ↗
              </a>
              <a
                href="https://www.npmjs.com/package/contextvault-cli"
                target="_blank"
                rel="noopener noreferrer"
                className="cv-landing-btn-ghost"
              >
                Install the CLI
              </a>
            </div>

            <div className="cv-landing-stats">
              <div className="cv-landing-stat">
                <div className="n">100%</div>
                <div className="l">
                  Provenance
                  <br />
                  by construction
                </div>
              </div>
              <div className="cv-landing-stat">
                <div className="n">6</div>
                <div className="l">
                  Primitives
                  <br />
                  one substrate
                </div>
              </div>
              <div className="cv-landing-stat">
                <div className="n">0</div>
                <div className="l">
                  Vendor lock-in
                  <br />
                  Apache 2.0 · self-host
                </div>
              </div>
            </div>
          </div>

          <div className="cv-landing-term" aria-hidden="true">
            <div className="cv-landing-term-bar">
              <div className="cv-landing-term-dots">
                <i />
                <i />
                <i />
              </div>
              <div className="cv-landing-term-title">~/contextvault — cv</div>
              <div className="cv-landing-term-title" style={{ color: "#b68c5a" }}>
                connected
              </div>
            </div>
            <div className="cv-landing-term-body">
              <span className="cm"># sign in once — opens your browser, picks a workspace</span>
              {"\n"}
              <span className="pr">$</span> <span className="kw">cv</span> login{"\n"}
              <span className="ok">✓</span> <span className="out">Authorized — workspace ws-demo-acme</span>
              {"\n\n"}
              <span className="cm"># browse the catalog — what every agent reads first</span>
              {"\n"}
              <span className="pr">$</span> <span className="kw">cv</span> ls <span className="st">engineering/architecture</span>
              {"\n"}
              <span className="out">  8 design-docs · 3 ADRs · 5 specs · 71 typed edges</span>
              {"\n\n"}
              <span className="cm"># mint a scoped token for an agent</span>
              {"\n"}
              <span className="pr">$</span> <span className="kw">cv</span> agent register <span className="st">weekly-digest</span> --grants <span className="st">{"'r:**'"}</span>
              {"\n"}
              <span className="ok">✓</span> <span className="out">Token saved · prefix cv_abc12345…</span>
              {"\n\n"}
              <span className="cm"># push the artifact it produced — provenance attributed automatically</span>
              {"\n"}
              <span className="pr">$</span> <span className="kw">cv</span> push <span className="st">/tmp/digest.md</span> <span className="st">product/summaries/</span>
              {"\n"}
              <span className="ok">✓</span> <span className="out">ctx://ws-demo-acme/product/summaries/digest.md  v1</span>
              <span className="blink" />
            </div>
            <div className="cv-landing-term-meta">
              <span>contextvault.metisos.co · 4 actors in workspace</span>
              <span style={{ color: "#b68c5a" }}>● live</span>
            </div>
          </div>
        </section>

        <footer className="cv-landing-footer">
          <span>contextvault.metisos.co · Apache-2.0 · Built on the ContextSync open spec</span>
          <span className="pwr">
            <span className="m">M</span> Powered by MetisOS
          </span>
        </footer>
      </main>
    </div>
  );
}
