import { createRootRoute } from "@tanstack/react-router"
import { NuqsAdapter } from "nuqs/adapters/tanstack-router"
import appCss from "../styles.css?url"
import { TooltipProvider } from "@/components/ui/tooltip"

import { RootDocument } from "@/components/root-document"
import { NotFound } from "@/components/not-found"
import { owner } from "@/lib/owner"

const title = `Liked Tweets - ${owner.name}`
const description = `A searchable archive of tweets liked by @${owner.name}.`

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
        title,
      },
      {
        name: "description",
        content: description,
      },
      {
        property: "og:title",
        content: title,
      },
      {
        property: "og:description",
        content: description,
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
        content: `@${owner.name}`,
      },
      {
        name: "twitter:title",
        content: title,
      },
      {
        name: "twitter:description",
        content: description,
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
