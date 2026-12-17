import {
  LayoutDashboard, Wallet, TrendingUp, Truck, FileText, Building2, Repeat, Users, Landmark, HandCoins, Hammer,
  PiggyBank, FileBarChart, BellRing, Settings,
} from "lucide-react";

export const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/tresorerie", label: "Trésorerie quotidienne", icon: Wallet },
  { href: "/previsions", label: "Prévisions", icon: TrendingUp },
  { href: "/fournisseurs", label: "Fournisseurs", icon: Truck },
  { href: "/factures", label: "Factures", icon: FileText },
  { href: "/charges-fixes", label: "Charges fixes", icon: Building2 },
  { href: "/abonnements", label: "Abonnements", icon: Repeat },
  { href: "/personnel", label: "Personnel", icon: Users },
  { href: "/tva", label: "TVA et fiscalité", icon: Landmark },
  { href: "/emprunts", label: "Emprunts", icon: HandCoins },
  { href: "/investissements", label: "Investissements", icon: Hammer },
  { href: "/budgets", label: "Budgets", icon: PiggyBank },
  { href: "/rapports", label: "Rapports", icon: FileBarChart },
  { href: "/alertes", label: "Alertes", icon: BellRing },
  { href: "/parametres", label: "Paramètres", icon: Settings },
] as const;
