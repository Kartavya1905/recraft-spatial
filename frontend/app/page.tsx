import Link from "next/link";

const STEPS = [
  { k: "Capture", d: "Photograph the waste you have. A pretrained open-vocabulary detector (OWLv2) finds each object, and same-type objects are counted on one card." },
  { k: "Inspect", d: "Correct labels, counts, sizes and condition. A rule-based safety gate blocks batteries, chemicals and broken glass." },
  { k: "Room", d: "Scan with your phone in AR, take a 360° set of photos, or measure by hand. The walls, tops and shelves it sees become spots you confirm." },
  { k: "Design", d: "The circular design compiler builds only what your materials allow, including decorations like vase sets, a wall garden and lanterns." },
  { k: "Place", d: "Each design gets its best spot, checked in 3D and redesigned if it does not fit. On ARCore phones, place it live at real size, anchored to the surface." },
  { k: "Build", d: "Step-by-step instructions, tools and any extra supplies, listed honestly." },
  { k: "Sort", d: "Every leftover gets an end state, using official NYC or Jersey City rules with source links." },
];

export default function Home() {
  return (
    <div>
      <section className="mx-auto max-w-6xl px-4 pb-10 pt-14 sm:px-6 sm:pt-20">
        <p className="eyebrow">Arbiter Hacks V1 · Rethinking Waste</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
          From waste to reality.
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-muted">
          ReCraft Spatial starts from what you already own. It turns bottles, boxes, cans and jars into buildable
          products sized for your room, then makes sure nothing left over goes to the wrong bin.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/studio" className="btn-primary px-5 py-3 text-base">Start with a photo</Link>
          <Link href="/studio?demo=1" className="btn-secondary px-5 py-3 text-base">Try the demo inventory</Link>
        </div>
        <p className="mt-3 text-xs text-muted">No account. Photos are analyzed in memory and never stored.</p>
      </section>

      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="card overflow-hidden">
          <div className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <div key={s.k} className="bg-card p-6">
                <div className="flex items-center gap-3">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-leaf-soft text-xs font-semibold text-leaf">
                    {i + 1}
                  </span>
                  <h2 className="font-semibold">{s.k}</h2>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted">{s.d}</p>
              </div>
            ))}
            <Link href="/evaluation" className="flex flex-col justify-between bg-card p-6 hover:bg-paper">
              <h2 className="font-semibold">Measured, not claimed</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">See the live evaluation: scenario results, safety checks and real vision metrics →</p>
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-6 px-4 py-14 sm:px-6 md:grid-cols-3">
        <div>
          <p className="eyebrow">Bidirectional design</p>
          <h3 className="mt-2 text-xl font-semibold tracking-tight">Waste + room → design</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Normal design picks a product and then buys materials. This works the other way round: your inventory and
            your measured space decide what can be built, and an oversized design is rebuilt rather than shrunk on screen.
          </p>
        </div>
        <div>
          <p className="eyebrow">Deterministic where it matters</p>
          <h3 className="mt-2 text-xl font-semibold tracking-tight">No AI guesses on safety</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Safety rules, material quantities, fit checks and recycling rules are plain code with tests. The vision model
            only proposes items, and you confirm them.
          </p>
        </div>
        <div>
          <p className="eyebrow">Honest by design</p>
          <h3 className="mt-2 text-xl font-semibold tracking-tight">Labelled demo data and AR</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Demo inventories are marked as demo data. AR opens only on devices that support it. Everywhere else you get a
            clearly labelled 3D room preview.
          </p>
        </div>
      </section>
    </div>
  );
}
