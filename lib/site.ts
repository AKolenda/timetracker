/**
 * A copy of this app run for someone else, such as a contractor's own site. It is opened over the
 * internet, so it asks for a password, and the server's owner manages its machines and email key.
 */
export const managedSite = process.env.NEXT_PUBLIC_MANAGED_SITE === "true"
