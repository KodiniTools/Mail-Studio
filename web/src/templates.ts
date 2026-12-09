/**
 * Mitgelieferte Vorlagen fuer ausgehende Mails.
 * Auszeichnung: "# Titel", "- Punkt", "Bezeichnung: Wert" (Infobox), "[Knopf](https://...)".
 * {{...}} sind Platzhalter, die vor dem Senden ersetzt werden muessen.
 */
export interface MailTemplate {
  id: string;
  label: string;
  subject: string;
  body: string;
}

export const TEMPLATES: MailTemplate[] = [
  {
    id: 'offerte',
    label: 'Offerte',
    subject: 'Offerte {{Nummer}}: {{Thema}}',
    body: `# Ihre Offerte

Guten Tag {{Name}}

Vielen Dank für das Gespräch. Wie besprochen erhalten Sie hier die Offerte.

Offerte-Nr.: {{Nummer}}
{{Position 1}}: CHF {{Betrag 1}}
{{Position 2}}: CHF {{Betrag 2}}
Total exkl. MwSt.: CHF {{Total}}

Die Offerte ist gültig bis {{Datum}}. Wenn alles passt, genügt eine kurze Bestätigung.

Freundliche Grüsse`,
  },
  {
    id: 'zahlung',
    label: 'Zahlungserinnerung',
    subject: 'Erinnerung: Rechnung {{Rechnungsnummer}}',
    body: `# Kurze Erinnerung

Guten Tag {{Name}}

Vermutlich ist es im Alltag untergegangen: Die folgende Rechnung ist noch offen.

Rechnung: {{Rechnungsnummer}}
Fällig seit: {{Datum}}
Offener Betrag: CHF {{Betrag}}
IBAN: {{IBAN}}

Bitte überweisen Sie den Betrag in den nächsten 10 Tagen. Falls die Zahlung schon unterwegs ist, betrachten Sie diese Nachricht als erledigt.

Freundliche Grüsse`,
  },
  {
    id: 'termin',
    label: 'Terminbestätigung',
    subject: 'Bestätigt: {{Thema}} am {{Datum}}',
    body: `# Termin bestätigt

Hallo {{Name}}

Gerne bestätige ich unseren Termin:

Thema: {{Thema}}
Datum: {{Datum}}
Zeit: {{Zeit}}
Ort: {{Ort}}

Falls etwas dazwischenkommt, antworten Sie einfach auf diese Mail. Ich freue mich auf das Gespräch.

Beste Grüsse`,
  },
  {
    id: 'update',
    label: 'Projekt-Update',
    subject: '{{Projekt}}: Stand der Woche',
    body: `# {{Projekt}}: Stand der Woche

Hallo {{Name}}

Hier der kurze Überblick:

- Erledigt: {{Erledigt}}
- In Arbeit: {{In Arbeit}}
- Als Nächstes: {{Als Nächstes}}

[Stand ansehen]({{Link}})

Bis bald`,
  },
];

/** Beispieltext fuer die Design-Vorschau auf der Konten-Seite. */
export const DESIGN_SAMPLE = `# Ihre Offerte

Guten Tag Frau Brunner

Vielen Dank für das Gespräch. Wie besprochen erhalten Sie hier die Offerte.

Offerte-Nr.: OF-2026-118
Konzept und Design: CHF 2400.00
Total exkl. MwSt.: CHF 4250.00

[Offerte bestätigen](https://example.com)

Freundliche Grüsse`;
