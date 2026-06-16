import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "apps/**/.next/**",
      "node_modules/**",
      "prisma/*.db",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    settings: {
      next: {
        rootDir: ["apps/web/"],
      },
    },
  },
  ...nextVitals,
  ...nextTypescript,
];

export default eslintConfig;
