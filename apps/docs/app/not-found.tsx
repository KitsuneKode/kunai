import { Scene } from "@/components/layout/scene";
import { SiteFrame } from "@/components/layout/site-frame";
import Link from "next/link";

export default function NotFound() {
  return (
    <SiteFrame>
      <main id="content">
        <section className="view lost">
          <Scene first art={{ wide: "/brand/kanna/scenes/not-found.webp" }} />
          <div className="band__in">
            <h1 className="big">Nothing plays here</h1>
            <p className="lead">The page may have moved, or the address has a typo.</p>
            <div className="actions">
              <Link className="button button--main" href="/">
                Go home
              </Link>
              <Link className="link" href="/docs">
                Read the guides
              </Link>
            </div>
          </div>
        </section>
      </main>
    </SiteFrame>
  );
}
