import { createRootRoute } from "@tanstack/react-router"
import { NuqsAdapter } from "nuqs/adapters/tanstack-router"
import appCss from "../styles.css?url"
import { TooltipProvider } from "@/components/ui/tooltip"

import { RootDocument } from "@/components/root-document"
import { NotFound } from "@/components/not-found"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, maximum-scale=1",
      },
      {
        title: "Liked Tweets - bduyng",
      },
      {
        name: "description",
        content:
          "A curated collection of liked tweets by bduyng, stored and searchable.",
      },
      {
        property: "og:title",
        content: "Liked Tweets - bduyng",
      },
      {
        property: "og:description",
        content: "Browse and search through my curated list of liked tweets.",
      },
      {
        property: "og:type",
        content: "website",
      },
      {
        name: "twitter:card",
        content: "summary",
      },
      {
        name: "twitter:creator",
        content: "@bduyng",
      },
      {
        name: "twitter:title",
        content: "Liked Tweets - bduyng",
      },
      {
        name: "twitter:description",
        content: "A searchable archive of my favorite moments on X.",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      {
        rel: "icon",
        href: "https://pbs.twimg.com/profile_images/1605448030471065600/qoWHyqkh_400x400.jpg",
      },
    ],
  }),
  shellComponent: ({ children }) => (
    <NuqsAdapter>
      <TooltipProvider>
        <RootDocument>{children}</RootDocument>
      </TooltipProvider>
    </NuqsAdapter>
  ),
  notFoundComponent: NotFound,
})
