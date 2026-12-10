/**
 * Store settings sections and their defaults.
 *
 * One JSON document per section in the `store_setting` table: the admin edits
 * them, the storefront reads the public ones, and anything never saved falls
 * back to the values here.
 */

export type BusinessSettings = {
  name: string;
  tagline: string;
  email: string;
  phone: string;
  mpesaRecipientName: string;
  mpesaRecipientPhone: string;
  whatsapp: string;
  address: string;
  instagram: string;
  facebook: string;
  x: string;
};

export type ThemeSettings = {
  brand: string;
  brandDark: string;
  accent: string;
  rose: string;
  promoBar: string;
  footer: string;
};

export type PromoMessage = { text: string; href: string };

export type HeroSlide = {
  kicker: string;
  title: string;
  text: string;
  cta: string;
  href: string;
  tone: string;
  /** Images shown on the slide (uploaded or picked from product images). */
  images: string[];
  /** Fallback when no images are set: covers of books with this tag. */
  coverTag: string;
};

export type HomeSection = {
  title: string;
  source: "tag" | "category" | "sale";
  value: string;
  enabled: boolean;
};

export type ContentSettings = {
  promoMessages: PromoMessage[];
  heroSlides: HeroSlide[];
  homeSections: HomeSection[];
  popularSearches: string[];
  announcement: string;
};

export type NavLink = { label: string; href: string };
export type NavColumn = { heading: string; href?: string; links: NavLink[] };
export type NavItem = { label: string; href: string; columns?: NavColumn[] };
export type NavigationSettings = { items: NavItem[]; footerLinks: NavLink[] };

export type ShippingSettings = {
  freeThresholdUsd: number;
  freeThresholdKes: number;
  fallbackUsd: number;
  fallbackKes: number;
};

export type EmailTemplate = { subject: string; body: string; enabled: boolean };

export type EmailSettings = {
  fromName: string;
  replyTo: string;
  templates: Record<
    | "order_placed"
    | "order_completed"
    | "order_shipped"
    | "order_delivered"
    | "review_request"
    | "customer_welcome"
    | "abandoned_cart"
    | "newsletter_welcome",
    EmailTemplate
  >;
  abandonedCartAfterHours: number;
  abandonedCartAuto: boolean;
};

export type ReportingSettings = { currency: string };

export type AffiliateSettings = {
  defaultCommissionPercent: number;
  cookieDays: number;
};

export type DescriptionTemplate = { name: string; html: string };

export type CatalogSettings = {
  units: string[];
  optionPresets: string[];
  /** Starts empty: the editor also offers every author already in the catalogue. */
  authors: string[];
  translators: string[];
  commentaries: string[];
  publishers: string[];
  languages: string[];
  descriptionTemplates: DescriptionTemplate[];
};

/**
 * Maintenance mode. While enabled the shop answers every page with "Under
 * Maintenance", except for browsers holding a preview pass: anyone who opens
 * a link carrying `?preview=<token>`. Changing the token revokes every pass
 * and link given out before. Never exposed to the storefront's pages.
 */
export type MaintenanceSettings = {
  enabled: boolean;
  token: string;
  message: string;
};

export type SettingsMap = {
  catalog: CatalogSettings;
  business: BusinessSettings;
  theme: ThemeSettings;
  content: ContentSettings;
  navigation: NavigationSettings;
  shipping: ShippingSettings;
  email: EmailSettings;
  reporting: ReportingSettings;
  affiliate: AffiliateSettings;
  maintenance: MaintenanceSettings;
};

export type SettingsKey = keyof SettingsMap;

/** Sections exposed to the storefront (never email or affiliate internals). */
export const PUBLIC_SETTINGS: SettingsKey[] = [
  "business",
  "theme",
  "content",
  "navigation",
  "shipping",
];

const sub = (handle: string, label: string): NavLink => ({
  label,
  href: `/books?category=${handle}`,
});

export const DEFAULT_SETTINGS: SettingsMap = {
  maintenance: {
    enabled: false,
    token: "",
    message: "We're making a few improvements to the shop and will be back shortly.",
  },
  catalog: {
    units: ["item", "set", "pack", "volume", "piece"],
    optionPresets: [
      "Paperback",
      "Hardcover",
      "Box Set",
      "Pocket Size",
      "Large Print",
      "Arabic",
      "English",
      "Bilingual",
    ],
    authors: [],
    translators: [],
    commentaries: [],
    publishers: [],
    languages: [],
    descriptionTemplates: [
      {
        name: "Book overview",
        html: "<p><strong>About this book</strong></p><p>Write a short summary here.</p><h3>Contents</h3><ul><li>Chapter or topic</li><li>Chapter or topic</li></ul><h3>Why read it</h3><p>Who it is for and what the reader gains.</p>",
      },
      {
        name: "Multi-volume set",
        html: "<p><strong>Complete set</strong> in volumes, boxed.</p><h3>Includes</h3><ol><li>Volume 1:</li><li>Volume 2:</li></ol><p>Translation and verification details.</p>",
      },
    ],
  },
  business: {
    name: "Maktabah Ruhayn",
    tagline:
      "Classical Islamic books, multi-volume collections, and verified editions, shipped from Nairobi.",
    email: "",
    phone: "",
    mpesaRecipientName: "",
    mpesaRecipientPhone: "",
    whatsapp: "",
    address: "Nairobi, Kenya",
    instagram: "",
    facebook: "",
    x: "",
  },
  // Heritage palette: Regency green, antique gold and dusty rose on ivory.
  theme: {
    brand: "#1f3f37",
    brandDark: "#142b25",
    accent: "#b08d57",
    rose: "#c4718a",
    promoBar: "#1f3f37",
    footer: "#1a3530",
  },
  content: {
    announcement: "",
    promoMessages: [
      { text: "Sale Items: Selected Titles Reduced", href: "/books?sale=1" },
      {
        text: "Pre-Order the 2027 Islamic Calendar",
        href: "/books?tag=coming-soon",
      },
    ],
    heroSlides: [
      {
        kicker: "Only from the Scholars",
        title: "Read the Classics",
        text: "Hadith, tafsir, fiqh and marriage in carefully verified editions, from the scholars who shaped the tradition.",
        cta: "Shop Now",
        href: "/books?tag=bestseller",
        tone: "sky",
        coverTag: "bestseller",
        images: [],
      },
      {
        kicker: "Suitable for All",
        title: "Laymen & Students",
        text: "From first booklets and workbooks to the major collections, place your order and enlighten yourself.",
        cta: "Shop the Catalog",
        href: "/books",
        tone: "sand",
        coverTag: "new-release",
        images: [],
      },
      {
        kicker: "Just Arrived",
        title: "New Arrivals",
        text: "Children's gift sets, board books and prayer guides, plus new editions of the classics.",
        cta: "Explore New Arrivals",
        href: "/books?tag=new-release",
        tone: "sand",
        coverTag: "new-release",
        images: [],
      },
      {
        kicker: "Worldwide Delivery",
        title: "From Nairobi to Your Door",
        text: "Shop and pay in your currency. Express and postal rates are calculated live at checkout.",
        cta: "Learn More",
        href: "/help#shipping",
        tone: "green",
        coverTag: "staff-pick",
        images: [],
      },
    ],
    homeSections: [
      {
        title: "Our Latest Products",
        source: "tag",
        value: "new-release",
        enabled: true,
      },
      {
        title: "Bestsellers",
        source: "tag",
        value: "bestseller",
        enabled: true,
      },
      {
        title: "Marriage & Family",
        source: "category",
        value: "marriage-family",
        enabled: true,
      },
      {
        title: "Our Booksellers Recommend",
        source: "tag",
        value: "staff-pick",
        enabled: true,
      },
      { title: "Sale Items", source: "sale", value: "", enabled: true },
      { title: "For Women", source: "category", value: "women", enabled: true },
      {
        title: "Pre-Order",
        source: "tag",
        value: "coming-soon",
        enabled: true,
      },
    ],
    popularSearches: [
      "Fortress of the Muslim",
      "Tafsir Ibn Kathir",
      "Sahih al-Bukhari",
      "Sealed Nectar",
      "Maqdis Quran",
      "Juz Amma",
      "Qaida",
      "Riyad us-Saliheen",
    ],
  },
  navigation: {
    items: [
      {
        label: "Bestsellers",
        href: "/books?tag=bestseller",
        columns: [
          {
            heading: "Bestsellers",
            href: "/books?tag=bestseller",
            links: [
              { label: "All Bestsellers", href: "/books?tag=bestseller" },
              {
                label: "Qur'an & Mushaf",
                href: "/books?tag=bestseller&category=quran-mushaf",
              },
              {
                label: "Hadith",
                href: "/books?tag=bestseller&category=hadith",
              },
            ],
          },
          {
            heading: "Recommended",
            links: [
              { label: "Booksellers' Picks", href: "/books?tag=staff-pick" },
              { label: "New Arrivals", href: "/books?tag=new-release" },
              { label: "Pre-Order", href: "/books?tag=coming-soon" },
              { label: "Sale Items", href: "/books?sale=1" },
            ],
          },
        ],
      },
      {
        label: "Books",
        href: "/books",
        columns: [
          {
            heading: "Departments",
            href: "/books",
            links: [
              sub("quran-mushaf", "Qur'an & Mushaf"),
              sub("tafsir", "Tafsir"),
              sub("hadith", "Hadith"),
              sub("fiqh-aqidah", "Fiqh & Aqidah"),
              sub("seerah-history", "Seerah & History"),
              sub("islamic-living", "Islamic Living"),
              sub("islamic-education", "Islamic Education & Arabic"),
              sub("childrens-books", "Children's Books"),
              sub("marriage-family", "Marriage & Family"),
              sub("women", "Women"),
              sub("arabic-books", "Arabic Books"),
              sub("gifts", "Gifts & Calendars"),
            ],
          },
        ],
      },
      { label: "Qur'an & Tafsir", href: "/books?category=quran-mushaf" },
      { label: "Marriage", href: "/books?category=marriage-family" },
      { label: "Women", href: "/books?category=women" },
      { label: "Arabic", href: "/books?category=arabic-books" },
      { label: "Hadith", href: "/books?category=hadith" },
      { label: "Seerah & History", href: "/books?category=seerah-history" },
      { label: "Children's Books", href: "/books?category=childrens-books" },
      { label: "Sale Items", href: "/books?sale=1" },
    ],
    footerLinks: [
      { label: "Help Center", href: "/help" },
      { label: "Order Status", href: "/order-status" },
      { label: "Shipping & Returns", href: "/help#shipping" },
      { label: "My Account", href: "/account" },
    ],
  },
  shipping: {
    freeThresholdUsd: 60,
    freeThresholdKes: 7500,
    fallbackUsd: 25,
    fallbackKes: 800,
  },
  email: {
    fromName: "Maktabah Ruhayn",
    replyTo: "",
    abandonedCartAfterHours: 24,
    abandonedCartAuto: false,
    templates: {
      order_placed: {
        enabled: true,
        subject: "Your order #{{order.display_id}} is confirmed",
        body: "Assalamu alaikum {{customer.first_name}},\n\nJazakAllahu khayran for choosing us. We’ve received your order and our team is getting it ready with care. May these books bring benefit to you and your family.\n\nOrder #{{order.display_id}}\n\n{{order.items}}\n\nOrder total: {{order.total}}\n\nWe’ll be in touch as soon as your parcel is on its way.\n\n{{order.status_button}}\n\nWith gratitude,\n{{store.name}}",
      },
      order_completed: {
        enabled: true,
        subject: "Your order #{{order.display_id}} is complete",
        body: "Assalamu alaikum {{customer.first_name}},\n\nA little note to let you know that order #{{order.display_id}} is complete. JazakAllahu khayran for placing your trust in our bookshop.\n\nWe hope your books bring you many moments of learning and benefit. Whenever you’re ready for your next read, we’d be delighted to welcome you back.\n\n{{store.browse_button}}\n\nWith warm wishes,\n{{store.name}}",
      },
      order_shipped: {
        enabled: true,
        subject: "Order #{{order.display_id}} has shipped",
        body: "Assalamu alaikum {{customer.first_name}},\n\nYour order #{{order.display_id}} is on its way.\n\nTracking: {{tracking.number}}\n{{tracking.url}}\n\n{{store.name}}",
      },
      order_delivered: {
        enabled: true,
        subject: "Order #{{order.display_id}} was delivered",
        body: "Assalamu alaikum {{customer.first_name}},\n\nYour order #{{order.display_id}} has been delivered. We hope you benefit from your books. If you have a moment, a review helps other readers: {{store.url}}/account\n\n{{store.name}}",
      },
      review_request: {
        enabled: true,
        subject: "How did you find your books from order #{{order.display_id}}?",
        body: "Assalamu alaikum {{customer.first_name}},\n\nWe hope your books from order #{{order.display_id}} have found a welcome place on your shelf. If you’ve had a chance to read them, would you share a few words about your experience?\n\nYour review helps other readers choose books that may benefit them too.\n\n{{review.buttons}}\n\nIf you’d like, you can also reply to this email with a photo of your purchase. We love seeing our books arrive in their new homes.\n\nJazakAllahu khayran for taking a moment to help our reading community.\n\nWith appreciation,\n{{store.name}}",
      },
      customer_welcome: {
        enabled: true,
        subject: "Welcome to {{store.name}}",
        body: "Assalamu alaikum {{customer.first_name}},\n\nYour account is ready. Track orders and write reviews at {{store.url}}/account.\n\n{{store.name}}",
      },
      abandoned_cart: {
        enabled: true,
        subject: "You left some books in your cart",
        body: "Assalamu alaikum,\n\nYou still have these books in your cart:\n\n{{cart.items}}\n\nPick up where you left off: {{store.url}}/cart\n\n{{store.name}}",
      },
      newsletter_welcome: {
        enabled: true,
        subject: "You're on the {{store.name}} list",
        body: "Assalamu alaikum,\n\nThank you for subscribing. Expect new arrivals, pre-orders and offers from our booksellers.\n\n{{store.name}}",
      },
    },
  },
  reporting: { currency: "kes" },
  affiliate: { defaultCommissionPercent: 10, cookieDays: 30 },
};

/** Shallow-merges saved values over defaults so new fields get defaults. */
export function withDefaults<K extends SettingsKey>(
  key: K,
  saved: unknown,
): SettingsMap[K] {
  const base = DEFAULT_SETTINGS[key];
  if (!saved || typeof saved !== "object") {
    return base;
  }
  if (key === "email") {
    const email = saved as Partial<EmailSettings>;
    return {
      ...DEFAULT_SETTINGS.email,
      ...email,
      templates: { ...DEFAULT_SETTINGS.email.templates, ...email.templates },
    } as SettingsMap[K];
  }
  return { ...base, ...(saved as object) } as SettingsMap[K];
}
