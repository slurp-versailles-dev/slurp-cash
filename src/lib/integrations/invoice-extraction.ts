import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

/**
 * Lecture automatique d'une facture (PDF ou photo) par l'API Claude.
 * Optionnelle : active seulement si ANTHROPIC_API_KEY est définie côté serveur.
 * Le résultat est TOUJOURS une proposition, vérifiée par l'utilisateur avant enregistrement.
 */
export const InvoiceExtractionSchema = z.object({
  supplier_name: z.string().nullable(),
  supplier_siren_or_vat: z.string().nullable(),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable().describe("AAAA-MM-JJ"),
  due_date: z.string().nullable().describe("AAAA-MM-JJ, seulement si écrite sur la facture"),
  amount_ht: z.number().nullable(),
  vat_amount: z.number().nullable(),
  amount_ttc: z.number().nullable(),
  vat_rates: z.array(z.number()).describe("Taux de TVA présents, ex. [5.5, 20]"),
  is_credit_note: z.boolean(),
  already_paid_mention: z.boolean().describe("La facture indique « payée », « acquittée » ou « réglée »"),
  payment_terms_text: z.string().nullable(),
  confidence: z.enum(["haute", "moyenne", "faible"]),
  warnings: z.array(z.string()).describe("Points à vérifier, en français"),
});
export type InvoiceExtraction = z.infer<typeof InvoiceExtractionSchema>;

export function extractionAvailable() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

export async function extractInvoice(bytes: Buffer, mimeType: string): Promise<{ ok: true; data: InvoiceExtraction } | { ok: false; reason: string }> {
  if (!extractionAvailable()) return { ok: false, reason: "Lecture automatique non configurée : saisissez les informations manuellement." };
  const client = new Anthropic({ maxRetries: 2, timeout: 90_000 });
  const data = bytes.toString("base64");
  const fileBlock: Anthropic.Beta.BetaContentBlockParam =
    mimeType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : (IMAGE_TYPES as readonly string[]).includes(mimeType)
        ? { type: "image", source: { type: "base64", media_type: mimeType as (typeof IMAGE_TYPES)[number], data } }
        : (null as never);
  if (!fileBlock) return { ok: false, reason: "Format non pris en charge par la lecture automatique (PDF, JPG, PNG, WEBP)." };
  try {
    const response = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(InvoiceExtractionSchema) },
      system:
        "Tu extrais les informations d'une facture fournisseur française pour un restaurant. N'invente rien : mets null si une valeur est absente ou illisible. " +
        "Montants en euros, nombres décimaux positifs (même pour un avoir). Distingue strictement HT, TVA et TTC ; vérifie que TTC = HT + TVA et signale tout écart dans warnings. " +
        "Les dates sont au format AAAA-MM-JJ. N'indique une date d'échéance que si elle figure sur le document.",
      messages: [{ role: "user", content: [fileBlock, { type: "text", text: "Extrais les informations de cette facture." }] }],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) return { ok: false, reason: "La lecture automatique n'a pas abouti : saisissez les informations manuellement." };
    return { ok: true, data: response.parsed_output };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, reason: "Clé de lecture automatique invalide (ANTHROPIC_API_KEY)." };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "Service de lecture saturé, réessayez dans une minute." };
    if (e instanceof Anthropic.APIError) return { ok: false, reason: `Lecture automatique indisponible (${e.status ?? "réseau"}).` };
    return { ok: false, reason: "Lecture automatique indisponible." };
  }
}
