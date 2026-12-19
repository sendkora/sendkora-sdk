import { defineConfig } from "@sendkora/templates";

// Our brand, written by hand.
export default defineConfig({
  template: 'letter',
  theme: {
    name: "Baobab",
    brand: "#2F6B3A",
    radius: 4,
    logo: { src: "https://baobab.example/logo.png", width: 200, height: 40 },
  },
  locale: "fr",
});
