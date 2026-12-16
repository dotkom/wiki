import { getCollection, type CollectionEntry } from "astro:content";
import {
  defineRouteMiddleware,
  type StarlightRouteData,
} from "@astrojs/starlight/route-data";

// How many to include in recent, before sending the rest to "Tidligere".
const RECENT_GROUP_COUNT = 3 as const;
// Used to group meetings into autumn and spring. This value was chosen arbitrarily.
const LAST_SPRING_DAY = "07-15" as const;

// Starlight doesn't publically export these types, so we extract them.
type Sidebar = StarlightRouteData["sidebar"];
type Link = Extract<Sidebar[number], { type: "link" }>;
type Group = Extract<Sidebar[number], { type: "group" }>;
type Archive = CollectionEntry<"docs">["data"]["archive"];

const pages = await getCollection("docs");

const pagesByHref = new Map(
  pages.map(({ id, body, data, filePath }) => {
    const href = id === "index" ? "/" : `/${id}/`;
    const isIndex = /\/index\.mdx?$/.test(filePath ?? "");

    const isEmpty = (body ?? "").trim() === "";

    return [
      href,
      {
        archive: data.archive,
        date: data.date,
        externalLink: data.link,
        filePath: filePath ?? id,
        order: data.sidebar.order ?? Number.MAX_VALUE,
        isIndex,
        isEmpty,
      },
    ];
  })
);

function getIndex(entries: Sidebar) {
  return entries.find(
    (entry): entry is Link =>
      entry.type === "link" && pagesByHref.get(entry.href)?.isIndex === true
  );
}

function getPage(link: Link | undefined) {
  if (link === undefined) {
    return undefined;
  }

  return pagesByHref.get(link.href);
}

function comparePages(left: Link | undefined, right: Link | undefined) {
  const first = getPage(left);
  const second = getPage(right);

  if (first === second) {
    return 0;
  }

  if (first === undefined) {
    return 1;
  }

  if (second === undefined) {
    return -1;
  }

  if (first.order !== second.order) {
    return first.order - second.order;
  }

  const firstDate = first.date?.getTime() ?? 0;
  const secondDate = second.date?.getTime() ?? 0;

  if (firstDate !== secondDate) {
    return secondDate - firstDate;
  }

  // We keep filename order because Norwegian collation puts “aa” after “z”.
  return first.filePath < second.filePath ? -1 : 1;
}

type meetingGroup = "autumn" | "spring" | "other";

function getMeetingGroupLabel(meetingGroup: meetingGroup) {
  switch (meetingGroup) {
    case "autumn":
      return "Høst";
    case "spring":
      return "Vår";
    case "other":
      return "Andre";
  }
}

function groupMeetings(meetings: Link[]): Group[] {
  const meetingGroups: Record<meetingGroup, Link[]> = {
    autumn: [],
    spring: [],
    other: [],
  };

  for (const meeting of meetings) {
    const date = getPage(meeting)?.date;

    if (date === undefined) {
      meetingGroups.other.push(meeting);
    } else if (date.toISOString().slice(5, 10) > LAST_SPRING_DAY) {
      meetingGroups.autumn.push(meeting);
    } else {
      meetingGroups.spring.push(meeting);
    }
  }

  const groups = Object.entries(meetingGroups) as [meetingGroup, Link[]][];

  return groups
    .filter(([, entries]) => entries.length > 0)
    .map(([meetingGroup, entries]) => ({
      type: "group",
      label: getMeetingGroupLabel(meetingGroup),
      entries,
      collapsed: false,
      badge: undefined,
    }));
}

function organizeGroups(groups: Group[], archive: Archive): Sidebar {
  let sortedGroups: Group[];

  if (archive === "meetings") {
    sortedGroups = groups.toSorted((left, right) => {
      return right.label.localeCompare(left.label);
    });
  } else {
    sortedGroups = groups.toSorted((left, right) => {
      const leftIndex = getIndex(left.entries);
      const rightIndex = getIndex(right.entries);

      return comparePages(leftIndex, rightIndex);
    });
  }

  const sections = sortedGroups.map((group) => {
    const index = getIndex(group.entries);
    const label = index?.label ?? group.label;

    if (index !== undefined && getPage(index)?.externalLink !== undefined) {
      return index;
    }

    group.collapsed = true;
    group.entries = organizeSidebar(group.entries, archive === "meetings");
    group.label =
      archive === "assemblies" ? label.replace(/^Genfors /, "") : label;

    return group;
  });

  if (archive !== undefined && sections.length > RECENT_GROUP_COUNT) {
    const older = sections.splice(RECENT_GROUP_COUNT);

    sections.push({
      type: "group",
      label: "Tidligere",
      entries: older,
      collapsed: true,
      badge: undefined,
    });
  }

  return sections;
}

function organizeSidebar(entries: Sidebar, isMeetingYear = false): Sidebar {
  const index = getIndex(entries);
  const indexPage = getPage(index);
  const hasIndexLink = index !== undefined && indexPage?.isEmpty === false;

  const groups = entries.filter((entry) => entry.type === "group");

  const links = entries
    .filter((entry) => entry.type === "link")
    .filter((link) => link !== index && getPage(link)?.isEmpty !== true)
    .toSorted((left, right) => comparePages(left, right));

  return [
    ...(hasIndexLink ? [index] : []),
    ...organizeGroups(groups, indexPage?.archive),
    ...(isMeetingYear ? groupMeetings(links) : links),
  ];
}

function flattenLinks(entries: Sidebar): Link[] {
  return entries.flatMap((entry) =>
    entry.type === "group" ? flattenLinks(entry.entries) : entry
  );
}

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const route = locals.starlightRoute;
  route.sidebar = organizeSidebar(route.sidebar);

  const links = flattenLinks(route.sidebar);

  for (const link of links) {
    const external = getPage(link)?.externalLink;

    if (external !== undefined) {
      link.href = external;
      link.isCurrent = false;
    }
  }

  // Starlight calculates pagination before middleware changes the sidebar order.
  const current = links.findIndex((link) => link.isCurrent);

  if (route.entry.data.prev === undefined) {
    route.pagination.prev = links[current - 1];
  }

  if (route.entry.data.next === undefined) {
    route.pagination.next = current === -1 ? undefined : links[current + 1];
  }
});
