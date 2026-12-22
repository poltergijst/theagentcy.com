// The agency's own starting point for every landing page: a static Next.js site
// without server code. Agents can't change these files (see rules.ts).
export const TEMPLATE_FILES: Record<string, string> = {
  'package.json': JSON.stringify(
    {
      name: 'client-site',
      private: true,
      scripts: { build: 'next build' },
      dependencies: { next: '16.5.1', react: '19.3.1', 'react-dom': '19.3.1' },
      devDependencies: {
        '@tailwindcss/turbopack': '4.3.3',
        '@types/node': '^20',
        '@types/react': '^19',
        '@types/react-dom': '^19',
        tailwindcss: '4.3.3',
        typescript: '^5',
      },
    },
    null,
    2
  ),
  'next.config.ts': `import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
};

export default nextConfig;
`,
  'tsconfig.json': JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2017',
        lib: ['dom', 'dom.iterable', 'esnext'],
        skipLibCheck: true,
        strict: true,
        noEmit: true,
        esModuleInterop: true,
        module: 'esnext',
        moduleResolution: 'bundler',
        resolveJsonModule: true,
        isolatedModules: true,
        jsx: 'react-jsx',
        incremental: true,
        plugins: [{ name: 'next' }],
        paths: { '@/*': ['./*'] },
      },
      include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts'],
      exclude: ['node_modules'],
    },
    null,
    2
  ),
  'app/globals.css': `@import "tailwindcss";
@import "./theme.css";

body {
  background: var(--color-background);
  color: var(--color-foreground);
  font-family: system-ui, sans-serif;
}
`,
  'app/layout.tsx': `import type { Metadata } from "next";
import site from "@/site.json";
import "./globals.css";

export const metadata: Metadata = {
  title: site.title,
  description: site.description,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang={site.lang}>
      <body>{children}</body>
    </html>
  );
}
`,
};

// Every project starts with these. Agents replace them.
export const STARTER_FILES: Record<string, string> = {
  'site.json': JSON.stringify({ title: 'New site', description: 'New site', lang: 'en' }, null, 2),
  'app/theme.css': `@theme {
  --color-background: #ffffff;
  --color-foreground: #171717;
  --color-accent: #2563eb;
}
`,
  'app/page.tsx': `export default function Page() {
  return <main />;
}
`,
};
