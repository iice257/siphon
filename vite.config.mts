import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Rewrites barrel imports from `@phosphor-icons/react` into direct CSR subpath imports,
 * cutting Rollup's module graph from ~4,980 files down to only the ~40 icons Siphon uses.
 */
function phosphorDirectImports(): Plugin {
  return {
    name: 'siphon-phosphor-direct-imports',
    enforce: 'pre',
    transform(code, id) {
      if (!/\.(tsx|ts|jsx|js)$/.test(id) || id.includes('node_modules')) return null;
      if (!code.includes('@phosphor-icons/react')) return null;
      const transformed = code.replace(
        /import\s*\{([^}]+)\}\s*from\s*['"]@phosphor-icons\/react['"];?/g,
        (_match, specifiers: string) => {
          return specifiers
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((spec) => {
              const parts = spec.split(/\s+as\s+/);
              const imported = parts[0].trim();
              const local = (parts[1] || parts[0]).trim();
              return `import { ${imported} as ${local} } from '@phosphor-icons/react/dist/csr/${imported}';`;
            })
            .join('\n');
        }
      );
      return transformed === code ? null : { code: transformed, map: null };
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [phosphorDirectImports(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/') || id.includes('node_modules/scheduler')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/framer-motion')) {
            return 'motion';
          }
        },
      },
    },
  },
});
