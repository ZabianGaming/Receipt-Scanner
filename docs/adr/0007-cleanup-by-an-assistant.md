# ADR 0007 — Item names are researched by an assistant, on request

**Status:** accepted 2026-12-28. Replaces the automatic suggestions of ADR 0006.

## Context

A small language model sees only the shorthand, so cryptic items got wrong names, and the owner had to accept or correct each one while saving. The owner has subscriptions to assistants that can look at the picture and search the web.

## Decision

- **An assistant cleans up when the owner asks for it.** It compares receipts with their pictures, corrects items and looks products up, following `docs/cleanup.md`. It isn't scheduled, and the app shows nothing about it.
- **What it finds is kept.** `products` holds each product, and `item_names` says what a store's code or shorthand means. New receipts get known names from there without any AI. One product can have different shorthand in different stores.
- **The owner's names win** over researched ones, and those win over suggestions. Items the owner corrected, stores, dates and totals are only changed after asking.
- **Everything can be undone.** Each cleanup is saved in one step and recorded with what was there before.
- **It works through `pnpm cleanup`**, which uses Wrangler's sign-in on the owner's computer. The Worker gets no new way in. The alternative, an API with its own key, would have been one more secret to protect.
- Cloudflare's models are only used for **Find names**, when tapped.

The owner agreed that full pictures go to the assistant's provider.

## Alternatives

- **Scheduled runs:** the owner wants to decide when it happens.
- **Plain SQL by the assistant:** no checks, no undo, and a mistake could reach any table.
