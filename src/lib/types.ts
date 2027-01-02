// The rows of the database, as the app sees them (see docs/DATA_MODEL.md and supabase/migrations).
import type { NotifyPrefs } from "@shared/notify-prefs.ts";
import type { BooksDocument, DocumentKind } from "@shared/documents.ts";
import type { AllocationKey, BuildingUnit, FiscalPeriod, JournalEntry, LedgerAccount } from "@shared/ledger.ts";
import type { BankAccount, BankRule, BankTransaction } from "@shared/bank.ts";
import type { Lease, Tenant } from "@shared/rent.ts";
import type { Bill, BillPayment, CapitalProject, CcaClass, MortgageRate, Supplier } from "@shared/bills.ts";
import type { TalCase, TalDocument, TalParty, TalReminder } from "@shared/tal.ts";
import type { OwnerRent, PropertyValuation } from "@shared/reports.ts";
import type { ItemState } from "@shared/notebook.ts";
import type { Schedule } from "@shared/schedule.ts";

export type Sync = { id: string; created_at?: string; updated_at?: string; updated_by?: string | null; updated_via?: string; deleted_at?: string | null };

export type Member = Sync & {
  auth_user_id: string | null; name: string; role: "adult" | "child" | "device"; needs_caregiver: boolean; color: string; emoji: string | null;
  aliases: string[]; birth_date: string | null; sort_order: number; active: boolean;
  notify_prefs?: NotifyPrefs; // what reaches this person's phone (supabase/functions/_shared/notify-prefs.ts)
  letterboxd_user?: string | null; letterboxd_synced_at?: string | null; letterboxd_error?: string | null; // their Letterboxd, read by the server
};
export type Setting = Sync & { value: Record<string, any> };
export type EventStatus = "confirmed" | "pending" | "declined" | "cancelled";
export type CalEvent = Sync & {
  title: string; description: string | null; location: string | null; all_day: boolean; starts_at: string; ends_at: string | null;
  start_date: string | null; end_date: string | null; kind: string; participant_ids: string[]; caregiver_ids: string[]; status: EventStatus;
  approver_ids: string[]; approval_requested_at?: string | null; approval_decided_by?: string | null; approval_decided_at?: string | null;
  approval_note?: string | null; created_by?: string | null; source?: string; gcal_event_id?: string | null; gcal_recurring?: boolean; birthday_id?: string | null; stay_id?: string | null;
};
export type EventComment = Sync & { event_id: string; author_id: string | null; body: string };
export type Birthday = Sync & { name: string; month: number; day: number; year: number | null; kind: "birthday" | "anniversary" | "memorial"; note: string | null; gift_ideas: string | null };
export type Countdown = Sync & { title: string; emoji: string | null; target_date: string; yearly: boolean; show_on_kiosk: boolean };
export type Dish = Sync & { name: string; tags: string[]; courses: string[]; source: string | null; ingredients: string | null; recipe: string | null; source_url: string | null; note: string | null; favorite: boolean; archived: boolean };
export type MealSlot = "breakfast" | "lunch" | "dinner";
export type MealKind = "home" | "leftovers" | "restaurant" | "takeout" | "other";
export type Meal = Sync & { date: string; slot: MealSlot; member_ids: string[]; dish_id: string | null; label: string | null; kind: MealKind; cook_ids: string[]; note: string | null };
export type ShoppingList = Sync & { name: string; emoji: string | null; sort_order: number; show_on_kiosk: boolean; url?: string | null };
export type ShoppingSection = Sync & { list_id: string; name: string; emoji: string | null; sort_order: number };
export type ShoppingItem = Sync & { list_id: string; section_id: string | null; name: string; note: string | null; needed: boolean; needed_at?: string | null; purchased_at: string | null; cart_at?: string | null; purchase_count?: number; sort_order: number };
export type TimeOfDay = "morning" | "afternoon" | "evening" | "anytime";
export type Chore = Sync & { title: string; emoji: string | null; description: string | null; assignee_ids: string[]; assignment: "fixed" | "rotate"; schedule: Schedule; time_of_day: TimeOfDay; start_date: string; end_date: string | null; active: boolean; sort_order: number };
export type Occurrence = Sync & { chore_id: string | null; title: string; emoji: string | null; due_date: string; due_until: string | null; postponed_to?: string | null; time_of_day: TimeOfDay; assignee_ids: string[]; status: "todo" | "done" | "skipped"; done_by: string | null; done_at: string | null; note: string | null; created_by?: string | null; stay_id?: string | null; inventory_stay_id?: string | null };
export type Arrival = Sync & { member_id: string; from_label: string | null; left_at: string; eta: string; notify_ids: string[]; arrived_at: string | null; note?: string | null;
  share_location?: boolean; // where I am may be kept and seen (app and OwnTracks); off: nothing is kept
  departed_at?: string | null; first_eta?: string | null }; // really left (position or "Je pars"); the time announced first (server)
// Where someone on the way home is: only the latest point, only during the trip (id = the trip's id)
export type ArrivalLocation = { id: string; lat: number | null; lng: number | null; accuracy: number | null; located_at: string | null; via: "app" | "owntracks" | null; updated_at?: string; deleted_at?: string | null };
export type Transport = "car" | "bus" | "train" | "plane" | "other";
export type Stay = Sync & {
  kind: "visit" | "vacation"; status: "planned" | "confirmed"; place: string; start_date: string; end_date: string; member_ids: string[];
  transport: Transport | null; carshare: boolean; carshare_booked: boolean; note: string | null; place_id?: string | null; // its notebook, found by the server from the place's name
};
// The notebook of a place the family goes back to (supabase/functions/_shared/notebook.ts)
export type Place = Sync & { name: string };
export type PlaceNote = Sync & { place_id: string; body: string; done_at: string | null; done_by: string | null; created_by?: string | null };
export type PlaceItem = Sync & { place_id: string; name: string; state: ItemState | null; quantity: number | null; note: string | null; checked_at: string | null; checked_by: string | null; sort_order: number };
export type GiftPerson = Sync & { name: string; birthday_id: string | null; member_id: string | null; for_birthday: boolean; for_christmas: boolean; note: string | null };
export type Occasion = "birthday" | "christmas";
export type Gift = Sync & {
  person_id: string; title: string; note: string | null; url: string | null; occasion: Occasion | null; year: number | null;
  bought_at: string | null; bought_by: string | null; wish_id: string | null; created_by?: string | null; kind?: GiftKind | null;
};
export type GiftKind = "main" | "stocking";
export type Notification = { id: string; member_id: string; kind: string; title: string; body: string | null; url: string | null; data: Record<string, any>; read_at: string | null; created_at: string; updated_at?: string; send_after?: string | null };

// The family's risks (adults only; scores from @shared/risks.ts)
export type RiskFamily = Sync & { key: string; title: string; short_title: string | null; color_light: string | null; color_dark: string | null; sort_order: number; archived: boolean };
export type RiskSubcategory = Sync & { family_id: string; key: string; title: string; short_title: string | null; sort_order: number; archived: boolean };
export type Risk = Sync & { code: number | null; title: string; description: string | null; subcategory_id: string; p_gross: number; i_gross: number;
  loss_low?: number | null; loss_high?: number | null; nature?: "evenement" | "condition" | "prevu"; p_override?: number | null;
  open_questions: string | null; owner_id: string | null; sort_order: number; archived: boolean };
export type RiskMitigation = Sync & { code: number | null; title: string; description: string | null; status: "en_place" | "en_cours" | "a_faire" | "abandonnee";
  owner_ids: string[]; due_date: string | null; done_at?: string | null; is_reserve: boolean; cost_estimate: number | null; note: string | null; chore_occurrence_id: string | null };
export type RiskEffect = Sync & { mitigation_id: string; risk_id: string; delta_p: number; delta_i: number };
export type RiskLink = Sync & { risk_a_id: string; risk_b_id: string; kind: "contagion" | "aggravation" | "couverture"; strength: number; rationale: string | null };
export type RiskScenario = Sync & { title: string; description: string | null; sort_order: number };
export type RiskScenarioMember = Sync & { scenario_id: string; risk_id: string };
export type RiskReview = Sync & { reviewed_on: string; note: string | null; snapshot: Record<string, any>; totals: Record<string, number> };
export type PreparednessItem = Sync & { name: string; kind: "eau" | "nourriture" | "bebe" | "sante" | "energie" | "outils" | "documents" | "argent" | "autre";
  qty_target: number | null; qty_on_hand: number; unit: string | null; expires_on: string | null; note: string | null; sort_order: number;
  mitigation_id: string | null; shopping_list_id: string | null; shopping_item_id: string | null };

// Films and series (supabase/functions/_shared/watch.ts): TMDB's columns are the server's, the rest the family's
export type WatchItem = Sync & {
  kind: "movie" | "tv"; tmdb_id: number | null; title: string; year: number | null; poster_path: string | null;
  original_title?: string | null; overview?: string | null; runtime?: number | null; genres?: string[]; credits?: string | null; rating?: number | null;
  tmdb_status?: string | null; providers?: { flatrate: string[]; rent: string[]; buy: string[]; link: string | null } | null; services?: string[]; checked_at?: string | null; letterboxd_slug?: string | null;
  last_episode?: { season: number; episode: number; name: string | null; air_date: string | null } | null;
  status: "a_voir" | "en_cours" | "vu" | "abandonne"; proposed_by: string | null; note: string | null; downloaded_at: string | null; watched_on: string | null;
};
export type WatchSeason = Sync & { item_id: string; number: number; name: string | null; episode_count: number | null; air_date: string | null; seen_at: string | null; downloaded_at: string | null; wanted_at?: string | null };

// The building's books (supabase/functions/_shared/ledger.ts): adults with two factors only; the kiosk gets no row
// reference_figures: the figures another source (the former app, the accountant) gave for each year, by source (src/lib/building.ts)
export type Building = Sync & { name: string; address: string | null; acquired_on: string | null; note: string | null; reference_figures?: Record<string, unknown> | null;
  rent_tracking_from?: string | null; drive_folders?: Partial<Record<DocumentKind, string>> };
export type BuildingUnitRow = Sync & BuildingUnit & { note: string | null; plan_floor?: number | null; plan_col?: number | null; plan_span?: number };
export type LedgerAccountRow = Sync & LedgerAccount & { note: string | null };
export type FiscalPeriodRow = Sync & FiscalPeriod & { note: string | null };
export type JournalEntryRow = Sync & JournalEntry;
export type BankAccountRow = Sync & BankAccount & { note: string | null };
export type BankTransactionRow = Sync & BankTransaction;
export type BankRuleRow = Sync & BankRule & { note: string | null };
export type TenantRow = Sync & Tenant;
export type LeaseRow = Sync & Lease;
export type SupplierRow = Sync & Supplier;
export type BillRow = Sync & Bill;
export type BillPaymentRow = Sync & BillPayment;
export type CapitalProjectRow = Sync & CapitalProject;
export type CcaClassRow = Sync & CcaClass;
export type MortgageRateRow = Sync & MortgageRate;
export type TalCaseRow = Sync & TalCase;
export type TalPartyRow = Sync & TalParty;
export type TalDocumentRow = Sync & TalDocument;
export type TalReminderRow = Sync & TalReminder;
export type PropertyValuationRow = Sync & PropertyValuation;
export type OwnerRentRow = Sync & OwnerRent;
export type AllocationKeyRow = Sync & AllocationKey & { note: string | null };
export type DocumentRow = Sync & BooksDocument;

export type Tables = {
  members: Member; settings: Setting; events: CalEvent; event_comments: EventComment; birthdays: Birthday; countdowns: Countdown; dishes: Dish;
  meal_plan: Meal; shopping_lists: ShoppingList; shopping_sections: ShoppingSection; shopping_items: ShoppingItem; chores: Chore;
  chore_occurrences: Occurrence; notifications: Notification; gift_people: GiftPerson; gifts: Gift; arrivals: Arrival; stays: Stay; places: Place; place_notes: PlaceNote; place_items: PlaceItem; arrival_locations: ArrivalLocation;
  risk_families: RiskFamily; risk_subcategories: RiskSubcategory; risks: Risk; risk_mitigations: RiskMitigation; risk_mitigation_effects: RiskEffect;
  risk_links: RiskLink; risk_scenarios: RiskScenario; risk_scenario_members: RiskScenarioMember; risk_reviews: RiskReview; preparedness_items: PreparednessItem;
  watch_items: WatchItem; watch_seasons: WatchSeason;
  buildings: Building; building_units: BuildingUnitRow; ledger_accounts: LedgerAccountRow; fiscal_periods: FiscalPeriodRow; journal_entries: JournalEntryRow;
  bank_accounts: BankAccountRow; bank_transactions: BankTransactionRow; bank_rules: BankRuleRow; tenants: TenantRow; leases: LeaseRow;
  suppliers: SupplierRow; capital_projects: CapitalProjectRow; bills: BillRow; bill_payments: BillPaymentRow; cca_classes: CcaClassRow; mortgage_rates: MortgageRateRow;
  tal_cases: TalCaseRow; tal_parties: TalPartyRow; tal_documents: TalDocumentRow; tal_reminders: TalReminderRow;
  property_valuations: PropertyValuationRow; owner_rents: OwnerRentRow; allocation_keys: AllocationKeyRow; documents: DocumentRow;
};
export type TableName = keyof Tables;
export const TABLES: TableName[] = ["members", "settings", "events", "event_comments", "birthdays", "countdowns", "dishes", "meal_plan", "shopping_lists",
  "shopping_sections", "shopping_items", "chores", "chore_occurrences", "notifications", "gift_people", "gifts", "arrivals", "stays", "places", "place_notes", "place_items", "arrival_locations",
  "risk_families", "risk_subcategories", "risks", "risk_mitigations", "risk_mitigation_effects", "risk_links", "risk_scenarios", "risk_scenario_members",
  "risk_reviews", "preparedness_items", "watch_items", "watch_seasons",
  "buildings", "building_units", "ledger_accounts", "fiscal_periods", "journal_entries", "bank_accounts", "bank_transactions", "bank_rules", "tenants", "leases",
  "suppliers", "capital_projects", "bills", "bill_payments", "cca_classes", "mortgage_rates",
  "tal_cases", "tal_parties", "tal_documents", "tal_reminders", "property_valuations", "owner_rents", "allocation_keys", "documents"];
