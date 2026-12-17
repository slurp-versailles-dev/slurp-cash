import type { Metadata } from "next";
import { Scale } from "lucide-react";
import { getContext } from "@/lib/context";
import { formatDate } from "@/lib/dates";
import { Badge, Card, LinkButton, Money, PageHeader } from "@/components/ui";
import { PricesTable } from "./table";

export const metadata: Metadata = { title: "Comparaison des prix" };

const norm = (s: string) => s.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");

export default async function PricesPage() {
  const ctx = await getContext();
  const { data } = await ctx.supabase.from("supplier_product_prices").select("*, supplier:suppliers(name)").eq("company_id", ctx.company.id).order("price_date", { ascending: false });
  const rows = data ?? [];
  // Dernier prix par (produit, unité, fournisseur) et variation vs le prix précédent.
  type Group = { product: string; unit: string; offers: { supplier: string; price: number; date: string; previous: number | null }[] };
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const key = `${norm(r.product_name)}|${r.unit}`;
    const g: Group = groups.get(key) ?? { product: r.product_name, unit: r.unit, offers: [] };
    const supplier = r.supplier?.name ?? "—";
    const existing = g.offers.find((o) => o.supplier === supplier);
    if (!existing) g.offers.push({ supplier, price: Number(r.unit_price_ht), date: r.price_date, previous: null });
    else if (existing.previous === null) existing.previous = Number(r.unit_price_ht);
    groups.set(key, g);
  }
  const comparisons = [...groups.values()].sort((a, b) => a.product.localeCompare(b.product, "fr"));
  return (
    <div className="space-y-4">
      <PageHeader icon={Scale} title="Comparaison des prix" subtitle="Dernier prix HT connu par fournisseur, pour une même unité" actions={<LinkButton href="/fournisseurs">Fournisseurs</LinkButton>} />
      {comparisons.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {comparisons.map((g) => {
            const best = Math.min(...g.offers.map((o) => o.price));
            return (
              <Card key={`${g.product}|${g.unit}`} title={g.product} subtitle={`Prix HT par ${g.unit}`}>
                <ul className="divide-y divide-forest-100 text-sm">
                  {g.offers.sort((a, b) => a.price - b.price).map((o) => {
                    const delta = o.previous ? ((o.price - o.previous) / o.previous) * 100 : null;
                    return (
                      <li key={o.supplier} className="flex items-center justify-between gap-2 py-2">
                        <span>{o.supplier} <span className="text-xs text-muted">· {formatDate(o.date)}</span></span>
                        <span className="flex items-center gap-2">
                          {delta !== null && Math.abs(delta) >= 0.5 && <Badge tone={delta > 0 ? "negative" : "positive"}>{delta > 0 ? "+" : ""}{delta.toFixed(1).replace(".", ",")} %</Badge>}
                          {o.price === best && g.offers.length > 1 && <Badge tone="positive">Moins cher</Badge>}
                          <Money value={o.price} className="font-semibold" />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
      <PricesTable rows={rows as never} />
    </div>
  );
}
