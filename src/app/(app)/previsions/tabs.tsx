import { Tabs } from "@/components/ui";
export function ForecastTabs({ current }: { current: string }) {
  return <Tabs current={current} items={[
    { key: "simulateur", label: "Prévision et scénarios", href: "/previsions" },
    { key: "mouvements", label: "Mouvements prévus", href: "/previsions/mouvements" },
    { key: "ca", label: "Chiffre d'affaires et saisonnalité", href: "/previsions/chiffre-affaires" },
  ]} />;
}
