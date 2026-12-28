# ADR 0006 — Full names for shorthand items

**Status:** accepted 2026-12-28. Since ADR 0007, suggestions are only made when asked for.

## Context

Receipts print shorthand such as `KS BATH TISS`. Fetch and similar apps match it with their own product catalogs, which aren't public. Barcode databases don't help much, because many receipts print a store's own code or none.

## Decision

- **Reading stays on the device.** Items are found by the parser, and checked against the subtotal, without any model.
- **The owner's names come first.** A confirmed name is kept for each store in `item_names`, by code and by shorthand.
- **Suggestions come from Cloudflare Workers AI**, for items without a known name. They are marked until the owner accepts them, and never replace a confirmed name. Everything works without them.
- **Only the store's name and the words of the items are sent**, never pictures, prices, codes or long numbers. [Cloudflare doesn't keep or train on them](https://developers.cloudflare.com/workers-ai/platform/data-usage/).
- **Free plan only.** 10,000 neurons a day are free, and requests fail after that, so nothing is charged. A receipt with 40 items takes roughly 70.

This changes the plan's "no generative AI" for this one, optional purpose. The owner approved it.

## Models

Eight models named the same 22 made-up and real lines. `mistral-small-3.1-24b-instruct` named the most lines correctly, in about 2 seconds. `gemma-4-26b-a4b-it` and `gpt-oss-120b` are used when it fails, because Cloudflare retires models regularly. A name is dropped when it has a number that isn't printed, or no word for one of the longer printed ones.
