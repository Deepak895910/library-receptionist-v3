import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers(){
    const privacy=[{key:'Cache-Control',value:'private, no-store, max-age=0'},{key:'X-Robots-Tag',value:'noindex, nofollow'}];
    return [
      {source:'/:path*',headers:[{key:'X-Content-Type-Options',value:'nosniff'},{key:'X-Frame-Options',value:'DENY'},{key:'Referrer-Policy',value:'same-origin'}]},
      ...['/library/:path*','/admin/:path*','/staff/:path*','/api/:path*'].map(source=>({source,headers:privacy})),
    ];
  },
};

export default nextConfig;
