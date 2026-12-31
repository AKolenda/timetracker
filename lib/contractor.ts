/**
 * Hours merged in from a contractor's own site. The entry's ID says where it came from, so it needs
 * no column of its own and can never be merged twice.
 */
const PREFIX = "contractor-"

export const contractorEntryId = (sourceId: string) => `${PREFIX}${sourceId}`

export const isContractorEntry = (entry: { id: string }) => entry.id.startsWith(PREFIX)

export const contractorName = process.env.NEXT_PUBLIC_CONTRACTOR_NAME || "Contractor"
