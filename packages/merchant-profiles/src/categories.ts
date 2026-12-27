const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

/** The first categories. The owner can rename or remove them, so code refers to them by ID. */
export const CATEGORY = { gas: id(1), groceries: id(2), dining: id(3), home: id(4), auto: id(5), health: id(6), shopping: id(7), other: id(8) } as const;

export const DEFAULT_CATEGORIES: { id: string; name: string }[] = [
  { id: CATEGORY.gas, name: 'Gas' },
  { id: CATEGORY.groceries, name: 'Groceries' },
  { id: CATEGORY.dining, name: 'Food & Dining' },
  { id: CATEGORY.home, name: 'Home' },
  { id: CATEGORY.auto, name: 'Auto' },
  { id: CATEGORY.health, name: 'Health' },
  { id: CATEGORY.shopping, name: 'Shopping' },
  { id: CATEGORY.other, name: 'Other' },
];
