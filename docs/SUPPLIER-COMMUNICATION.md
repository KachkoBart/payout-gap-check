# Supplier communication

## Try the supplier workflow

1. Open the local workspace and choose **Load sample workspace**.
2. Open **Cedar Studio Equipment** or **Alder Membership Print**, then **Agree a new deadline**. The editable draft uses the invoice reference, date, time and zone. **Copy draft** copies it locally.
3. With `POLZA_API_KEY` configured, paste a synthetic reply or choose **Try a tentative reply**, then **Review with two agents**. The tentative reply keeps the 16:00 deadline.
4. Try a synthetic unconditional confirmation. The preview cites the exact reply and bank row. **Apply confirmed deadline** creates a new payment version at 16:40 CET, with a combined shortfall of €1,450. The original PDF keeps 16:00.

The supplier reviewer sees the current reply, invoice reference and up to six recent replies from the selected profile. The bank reviewer sees the proposed deadline and statement. Both join the same Mozaik runtime and their initial Polza requests overlap. Code verifies the bank finding and requires literal, unconditional agreement for the exact invoice, date, time and zone before the apply button appears. The checkbox is the operator's attestation about the synthetic source. The application has no sending action.

On import, choose a new supplier history or select an existing one. For an existing history, the PDF header must name the selected supplier. Replies on the active versions of linked invoices form that supplier's memory. Two suppliers with the same display name can have separate histories. The original sample controls also work without Polza using a narrow local rule.

![Cedar card with the confirmed 16:40 deadline, reviewer evidence and both replies](images/supplier-review.png)

The browser run used GPT-4.1 Mini and four synthetic replies. Each supplier's first review had zero prior replies and its second review had one. The two requests overlapped in every review and the quoted bank evidence was CSV-R5. [Saved live results](../evidence/supplier-replies/live-polza.json) · [Mozaik concurrent agents](https://docs.jigjoy.ai/docs/concurrent-agents)

## Writing rules for drafts

- Open with the specific request and its invoice reference. Give the absolute date, local time and time zone.
- Ask for one action, with a short subject and a couple of plain sentences.
- Keep internal balances and funding gaps in the workspace. Use a first name or an explanation only when the operator has supplied it. Save any approved phrasing as a style example.

The service manual recommends a specific subject, an early main point and a clear next step. The ONS guide recommends clear language and active voice. [GOV.UK email writing](https://www.gov.uk/service-manual/design/sending-emails-and-text-messages#how-to-write-emails-and-text-messages) · [ONS plain language](https://service-manual.ons.gov.uk/content/writing-for-users/plain-language)

## Next steps

1. **Supplier preferences.** Keep operator-approved contacts, language, standing terms and examples of preferred phrasing. Record the source for each standing term.
2. **Work across suppliers.** Show invoices awaiting a response, uncertain replies and confirmed changes. Prepare individual editable drafts for a selected group and keep bank data and terms scoped to each supplier.
3. **Measure the added value.** Freeze a larger set of conditional replies, counteroffers, forwarded quotations and suppliers with overlapping references. Measure false approvals, correct citations and time to write and review a note. Compare draft pairs for naturalness and ease of reply while keeping the facts fixed.
