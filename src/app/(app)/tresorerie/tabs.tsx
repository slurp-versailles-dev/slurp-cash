import { Tabs } from "@/components/ui";

export function TreasuryTabs({ current }: { current: string }) {
  return (
    <Tabs current={current} items={[
      { key: "jour", label: "Quotidienne", href: "/tresorerie?vue=jour" },
      { key: "semaine", label: "Hebdomadaire", href: "/tresorerie?vue=semaine" },
      { key: "mois", label: "Mensuelle", href: "/tresorerie?vue=mois" },
      { key: "annee", label: "Annuelle", href: "/tresorerie?vue=annee" },
      { key: "operations", label: "Opérations bancaires", href: "/tresorerie/operations" },
      { key: "rapprochement", label: "Rapprochement", href: "/tresorerie/rapprochement" },
      { key: "import", label: "Import de relevés", href: "/tresorerie/import" },
    ]} />
  );
}
