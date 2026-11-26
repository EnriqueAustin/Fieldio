const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
    transpilePackages: ['@fieldio/ui', '@fieldio/database'],
    // Docker builds set NEXT_OUTPUT=standalone for a small self-contained server.
    ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' } : {}),
    experimental: {
        serverComponentsExternalPackages: ['@prisma/client', 'bcryptjs'],
        // Trace files from the monorepo root so workspace packages are included.
        outputFileTracingRoot: path.join(__dirname, '../../'),
    },
};

module.exports = nextConfig;
