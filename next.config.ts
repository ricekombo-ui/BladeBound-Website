import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    domains: [],
  },
  async headers() {
    // Unlisted studio: keep it out of search results even if a link leaks.
    const hidden = [
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ];
    return [
      { source: "/studio", headers: hidden },
      { source: "/api/studio", headers: hidden },
    ];
  },
  async redirects() {
    return [
      // Old "Support" page lives on as The Armory
      { source: "/support", destination: "/armory", permanent: true },
    ];
  },
};

export default nextConfig;
