import { Suspense } from "react"
import Link from "next/link"
import { CategoryDirection } from "@prisma/client"
import { Archive, ArchiveRestore, Edit3, FolderKanban, Plus } from "lucide-react"
import { archiveCategory, saveCategory } from "@/app/actions"
import { StatusBanner } from "@/components/status-banner"
import { HoldToConfirmButton } from "@/components/ui/hold-to-confirm-button"
import {
  InlineEditCancelButton,
  InlineEditContent,
  InlineEditScope,
  InlineEditTrigger,
} from "@/components/ui/inline-edit-expand"
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives"
import { FormCardSkeleton, ListCardSkeleton } from "@/components/ui/skeletons"
import { requireAuthenticatedContext } from "@/lib/services/auth.service"
import { listCategories } from "@/lib/services/categories.service"

const DIRECTION_LABELS: Record<CategoryDirection, string> = {
  DEBIT: "Debit only",
  CREDIT: "Credit only",
  BOTH: "Bidirectional",
}

async function CategoriesContent({
  userId,
  query,
}: {
  userId: string
  query: Record<string, string | undefined>
}) {
  const categories = await listCategories(userId)
  const activeCategories = categories.filter(c => !c.archivedAt)
  const editingCat = query.edit ? categories.find(c => c.id === query.edit) ?? null : null

  return (
    <>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle>{editingCat ? `Edit Category: ${editingCat.name}` : "Create Category"}</CardTitle>
            </CardHeader>
            <CardContent>
              <form action={saveCategory} className="space-y-3">
                <input type="hidden" name="intent" value="category" />
                {editingCat && <input type="hidden" name="id" value={editingCat.id} />}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="field sm:col-span-2">
                    Category Name
                    <input
                      name="name"
                      required
                      maxLength={100}
                      defaultValue={editingCat?.name ?? ""}
                      placeholder="e.g. Education"
                    />
                  </label>
                  <label className="field">
                    Colour
                    <input
                      name="color"
                      type="color"
                      defaultValue={editingCat?.color ?? "#6366F1"}
                      className="h-10 p-1 cursor-pointer"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="field">
                    Direction
                    <select name="direction" defaultValue={editingCat?.direction ?? "DEBIT"}>
                      {Object.entries(DIRECTION_LABELS).map(([v, label]) => (
                        <option key={v} value={v}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Icon tag (optional)
                    <input
                      name="icon"
                      maxLength={50}
                      defaultValue={editingCat?.icon ?? "tag"}
                      placeholder="e.g. book, home"
                    />
                  </label>
                  {!editingCat && (
                    <label className="field">
                      Initial Subcategory
                      <input name="initialSubcategory" maxLength={100} defaultValue="General" />
                    </label>
                  )}
                </div>

                <div className="flex flex-wrap gap-4 pt-1 text-xs text-[var(--muted)]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      name="requiresFundName"
                      defaultChecked={editingCat?.requiresFundName ?? false}
                      className="min-h-0 h-4 w-4"
                    />
                    Require fund/instrument name (SIP / Investments)
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      name="excludeFromCashFlow"
                      defaultChecked={editingCat?.excludeFromCashFlow ?? false}
                      className="min-h-0 h-4 w-4"
                    />
                    Exclude from cash-flow totals (Internal Transfers / Card Bill Settlements)
                  </label>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <Button type="submit">{editingCat ? "Update Category" : "Create Category"}</Button>
                  {editingCat && (
                    <Button asChild variant="secondary">
                      <Link href="/categories">Cancel</Link>
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Add Subcategory</CardTitle>
            </CardHeader>
            <CardContent>
              {activeCategories.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">Create an active category first.</p>
              ) : (
                <form action={saveCategory} className="space-y-3">
                  <input type="hidden" name="intent" value="subcategory" />
                  <label className="field">
                    Parent Category
                    <select name="categoryId" required>
                      {activeCategories.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({DIRECTION_LABELS[c.direction]})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Subcategory Name
                    <input name="name" required maxLength={100} placeholder="e.g. Online Courses" />
                  </label>
                  <Button type="submit">
                    <Plus className="h-4 w-4" />
                    Add Subcategory
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>

        {categories.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <FolderKanban className="h-9 w-9 mx-auto text-[var(--muted)] mb-3" />
              <p className="text-sm font-medium">No categories configured</p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {categories.map(cat => {
              const isArchived = Boolean(cat.archivedAt)
              return (
                <Card key={cat.id} className={isArchived ? "opacity-70" : ""}>
                  <InlineEditScope defaultOpen={editingCat?.id === cat.id}>
                    <CardHeader className="flex flex-row items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            aria-hidden="true"
                            className="inline-block h-3 w-3 rounded-full shrink-0"
                            style={{ backgroundColor: cat.color || "#6366F1" }}
                          />
                          <CardTitle>{cat.name}</CardTitle>
                          {cat.excludeFromCashFlow && <Badge tone="delta">Excluded</Badge>}
                          {isArchived && <Badge tone="neutral">Archived</Badge>}
                        </div>
                        <CardDescription>
                          {[
                            DIRECTION_LABELS[cat.direction],
                            cat.requiresFundName ? "Fund required" : null,
                            `${cat._count.transactions} transactions`,
                            `${cat.subcategories.length} subcategories`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-1">
                        <InlineEditTrigger ariaLabel={`Edit ${cat.name}`} />
                        <form action={archiveCategory}>
                          <input type="hidden" name="id" value={cat.id} />
                          <input type="hidden" name="restore" value={isArchived ? "1" : "0"} />
                          {isArchived ? (
                            <Button type="submit" variant="ghost" size="sm" title="Restore">
                              <ArchiveRestore className="h-3.5 w-3.5" />
                            </Button>
                          ) : (
                            <HoldToConfirmButton
                              variant="ghost"
                              size="icon"
                              ariaLabel={`Hold to archive ${cat.name}`}
                              title="Hold to archive"
                            >
                              <Archive className="h-3.5 w-3.5" />
                            </HoldToConfirmButton>
                          )}
                        </form>
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-3">
                      <InlineEditContent className="pt-0 pb-2">
                        <form
                          action={saveCategory}
                          className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-3"
                        >
                          <input type="hidden" name="intent" value="category" />
                          <input type="hidden" name="id" value={cat.id} />
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="field">
                              Name
                              <input name="name" required maxLength={100} defaultValue={cat.name} />
                            </label>
                            <label className="field">
                              Direction
                              <select name="direction" defaultValue={cat.direction}>
                                <option value="DEBIT">Debit</option>
                                <option value="CREDIT">Credit</option>
                                <option value="BOTH">Both</option>
                              </select>
                            </label>
                            <label className="field">
                              Color
                              <input
                                name="color"
                                type="color"
                                defaultValue={cat.color || "#3fb68b"}
                                className="h-10 p-1 cursor-pointer"
                              />
                            </label>
                            <label className="field">
                              Icon key
                              <input name="icon" maxLength={50} defaultValue={cat.icon ?? "tag"} />
                            </label>
                          </div>
                          <div className="flex flex-wrap gap-3 text-xs text-[var(--muted)]">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                name="requiresFundName"
                                defaultChecked={cat.requiresFundName}
                                className="min-h-0 h-4 w-4"
                              />
                              Require fund name
                            </label>
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                name="excludeFromCashFlow"
                                defaultChecked={cat.excludeFromCashFlow}
                                className="min-h-0 h-4 w-4"
                              />
                              Exclude from cash flow
                            </label>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <InlineEditCancelButton />
                            <Button type="submit" size="sm">Save category</Button>
                          </div>
                        </form>
                      </InlineEditContent>

                      <ul className="divide-y divide-[var(--border)] text-sm">
                        {cat.subcategories.map(sub => {
                          const subArchived = Boolean(sub.archivedAt)
                          return (
                            <li key={sub.id} className="py-2">
                              <InlineEditScope>
                                <div className="flex items-center justify-between gap-2">
                                  <span className={subArchived ? "line-through text-[var(--muted)]" : ""}>
                                    {sub.name}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <InlineEditTrigger
                                      label="Rename"
                                      hideIcon
                                      ariaLabel={`Rename ${sub.name}`}
                                      className="h-7 px-2 text-xs"
                                    />
                                    <form action={saveCategory}>
                                      <input type="hidden" name="intent" value="toggle-subcategory-archive" />
                                      <input type="hidden" name="categoryId" value={cat.id} />
                                      <input type="hidden" name="id" value={sub.id} />
                                      <input type="hidden" name="restore" value={subArchived ? "1" : "0"} />
                                      {subArchived ? (
                                        <button
                                          type="submit"
                                          className="text-xs text-[var(--muted)] hover:text-[var(--text)] cursor-pointer bg-transparent border-0 p-1"
                                        >
                                          Restore
                                        </button>
                                      ) : (
                                        <HoldToConfirmButton
                                          variant="ghost"
                                          size="sm"
                                          holdingLabel="Hold…"
                                          confirmedLabel="Archived"
                                          className="h-7 px-2 text-xs"
                                        >
                                          Archive
                                        </HoldToConfirmButton>
                                      )}
                                    </form>
                                  </div>
                                </div>
                                <InlineEditContent className="pt-2 pb-1">
                                  <form action={saveCategory} className="flex items-center gap-2">
                                    <input type="hidden" name="intent" value="subcategory" />
                                    <input type="hidden" name="categoryId" value={cat.id} />
                                    <input type="hidden" name="id" value={sub.id} />
                                    <input
                                      name="name"
                                      defaultValue={sub.name}
                                      required
                                      maxLength={100}
                                      className="!h-9 text-xs flex-1"
                                    />
                                    <InlineEditCancelButton />
                                    <Button type="submit" size="sm">
                                      Save
                                    </Button>
                                  </form>
                                </InlineEditContent>
                              </InlineEditScope>
                            </li>
                          )
                        })}
                      </ul>
                    </CardContent>
                  </InlineEditScope>
                </Card>
              )
            })}
          </div>
        )}
    </>
  )
}

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const ctx = await requireAuthenticatedContext()
  const query = await searchParams

  return (
    <div className="space-y-6">
      <PageHeader
        title="Categories"
        subtitle="Organize income and spending into categories and subcategories."
        actions={
          <Button asChild variant="secondary" size="sm">
            <Link href="/analytics">Insights →</Link>
          </Button>
        }
      />

      <StatusBanner saved={query.saved} error={query.error} />

      <Suspense
        fallback={
          <div className="space-y-6">
            <FormCardSkeleton fields={4} />
            <ListCardSkeleton rows={5} />
          </div>
        }
      >
        <div className="space-y-6 outflow-reveal">
          <CategoriesContent userId={ctx.userId} query={query} />
        </div>
      </Suspense>
    </div>
  )
}
