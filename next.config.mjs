/** @type {import('next').NextConfig} */
const nextConfig = {
  // Allows the seeded mobile fixture server to run beside a normal dev server.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // A self-hosted database answers under /db on the site itself, so it needs no address of its own.
  rewrites: async () => process.env.SUPABASE_SERVER_URL ? [{ source: "/db/rest/v1/:path*", destination: `${process.env.SUPABASE_SERVER_URL}/:path*` }] : [],
}

export default nextConfig
