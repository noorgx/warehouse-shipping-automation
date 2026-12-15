// Customer email bodies that need more than one line of formatting. Pure: callers load the data.

export type Shortage = { sku: string; qty: number };

/** "These items will ship separately..." with one line per missing item: quantity, product name, SKU. */
export function backorderText(shortages: Shortage[], titles: Map<string, string>): string {
	const lines = shortages.map((s) => {
		const title = titles.get(s.sku);
		return `- ${s.qty} x ${title ? `${title} (${s.sku})` : s.sku}`;
	});
	return `These items will ship separately when back in stock:\n${lines.join('\n')}\n`;
}
