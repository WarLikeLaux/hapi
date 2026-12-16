export function formatResponseQuoteInsertion(draft: string, excerpt: string): string {
    const quote = excerpt.trim().split(/\r?\n/).map(line => line ? `> ${line}` : '>').join('\n')
    // Separate the quote from adjacent paragraphs, including the comment typed next.
    const separator = !draft || draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n'
    return separator + quote + '\n\n'
}
