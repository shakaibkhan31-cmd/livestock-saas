import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getUserFarmAndRole } from '@/utils/rbac'

export default async function NewAnimalPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const params = await searchParams
  const errorMessage = params.error

  const { user, farm, role } = await getUserFarmAndRole()
  if (!user) return redirect('/login')
  if (!farm) return redirect('/onboarding')

  const isAdmin = role === 'admin'
  const supabase = await createClient()

  // Smart Tag Auto-Suggestion
  const { data: existingAnimals } = await supabase
    .from('livestock_master')
    .select('tag_id')
    .eq('farm_id', farm.id)

  let suggestedTag = 'G-01'
  if (existingAnimals && existingAnimals.length > 0) {
    const numbers = existingAnimals
      .map(a => parseInt((a.tag_id || '').replace(/[^0-9]/g, ''), 10))
      .filter(num => !isNaN(num))
    const maxNum = Math.max(...numbers, 0)
    suggestedTag = `G-${String(maxNum + 1).padStart(2, '0')}`
  }

  // Server Action for Form & Photo Upload
  const registerAnimal = async (formData: FormData) => {
    'use server'
    const auth = await getUserFarmAndRole()
    if (!auth.user) return redirect('/login')
    if (!auth.farm) return redirect('/onboarding')

    const currentFarm = auth.farm
    const userIsAdmin = auth.role === 'admin'

    const tag_id = formData.get('tag_id') as string
    const species = formData.get('species') as string
    const breed_name = formData.get('breed_name') as string
    const ownership = formData.get('ownership') as string
    const client_name = formData.get('client_name') as string
    const client_phone = formData.get('client_phone') as string
    const sex = formData.get('sex') as string
    const dob = formData.get('dob') as string
    const acquisition_date = formData.get('acquisition_date') as string
    const status = (formData.get('status') as string) || 'Active'
    const cost_basis = userIsAdmin ? (formData.get('cost_basis') as string) : ''
    const monthly_boarding_rate = userIsAdmin ? (formData.get('monthly_boarding_rate') as string) : ''
    const photoFile = formData.get('photo') as File | null

    const supabaseClient = await createClient()

    let photo_url: string | null = null

    // Upload Photo to Supabase Storage if selected
    if (photoFile && photoFile.size > 0) {
      const fileExt = photoFile.name.split('.').pop() || 'jpg'
      const fileName = `${currentFarm.id}/${tag_id}-${Date.now()}.${fileExt}`

      const { error: uploadError } = await supabaseClient.storage
        .from('animal-photos')
        .upload(fileName, photoFile, {
          cacheControl: '3600',
          upsert: false,
        })

      if (uploadError) {
        console.error('Photo Upload Error:', uploadError.message)
        return redirect(`/animals/new?error=${encodeURIComponent('Photo upload failed: ' + uploadError.message)}`)
      }

      const { data: publicUrlData } = supabaseClient.storage
        .from('animal-photos')
        .getPublicUrl(fileName)

      photo_url = publicUrlData.publicUrl
    }

    const insertData: Record<string, any> = {
      farm_id: currentFarm.id,
      tag_id,
      species,
      ownership,
      client_name: ownership === 'Client' ? (client_name || 'Client') : null,
      client_phone: ownership === 'Client' ? (client_phone || null) : null,
      sex,
      status,
      cost_basis: userIsAdmin && cost_basis ? parseFloat(cost_basis) : 0,
      monthly_boarding_rate:
        userIsAdmin && ownership === 'Client' && monthly_boarding_rate
          ? parseFloat(monthly_boarding_rate)
          : 0,
      photo_url,
    }

    if (breed_name) insertData.breed_name = breed_name
    if (dob) insertData.dob = dob
    if (acquisition_date) insertData.acquisition_date = acquisition_date

    const { error } = await supabaseClient.from('livestock_master').insert([insertData])

    if (error) {
      console.error('Supabase Insert Error:', error.message)
      return redirect(`/animals/new?error=${encodeURIComponent(error.message)}`)
    }

    return redirect('/animals')
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-2xl mx-auto">
        {/* Header Navigation */}
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Register New Animal</h1>
            <p className="text-sm text-slate-500 mt-0.5">
              {isAdmin
                ? 'Add visual profile, multi-species classification & ownership terms.'
                : 'Add visual profile, tag ID & species classification.'}
            </p>
          </div>
          <Link
            href="/animals"
            className="text-sm font-medium text-slate-600 hover:text-slate-900 bg-white px-3.5 py-2 rounded-xl border border-slate-200 shadow-sm transition"
          >
            ← Back to Master
          </Link>
        </div>

        {/* Main Card */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          {errorMessage && (
            <div className="p-4 bg-red-50 border-b border-red-200 text-red-700 text-sm flex items-center gap-2">
              <span className="font-semibold">Error:</span> {decodeURIComponent(errorMessage)}
            </div>
          )}
          <style>{`
            #palai-section { display: none; }
            form:has(input[name="ownership"][value="Client"]:checked) #palai-section { display: block; }
          `}</style>
          <form action={registerAnimal} className="p-6 sm:p-8 space-y-6">

            {/* Section 1: Visual Identification (Photo Upload) */}
            <div>
              <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">1. Visual Identification</h2>
              <div className="flex items-center gap-5 p-4 bg-slate-50 border border-dashed border-slate-300 rounded-xl">
                <div className="h-20 w-20 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0 shadow-sm">
                  <img id="photo-preview" src="" alt="Preview" className="h-full w-full object-cover hidden" />
                  <span id="photo-placeholder" className="text-2xl text-slate-400">📷</span>
                </div>
                <div className="flex-1">
                  <label className="block text-sm font-medium text-slate-700 mb-1">Animal Photo (Optional)</label>
                  <input
                    name="photo"
                    type="file"
                    accept="image/*"
                    id="photo-input"
                    className="block w-full text-sm text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-green-50 file:text-green-700 hover:file:bg-green-100 transition cursor-pointer"
                  />
                  <p className="text-xs text-slate-400 mt-1">JPG, PNG or WEBP. Helps identify animals quickly in master view.</p>
                </div>
              </div>
            </div>

            <hr className="border-slate-100" />

            {/* Section 2: Identification & Classification */}
            <div>
              <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">2. Identification & Classification</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Tag ID / Identifier <span className="text-red-500">*</span>
                    <span className="text-xs text-green-600 font-normal ml-2">(Auto-suggested: {suggestedTag})</span>
                  </label>
                  <input
                    name="tag_id"
                    type="text"
                    required
                    defaultValue={suggestedTag}
                    placeholder="e.g., G-07, C-102"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono font-medium placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Species</label>
                    <select name="species" className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition">
                      <option value="Goat">Goat</option>
                      <option value="Sheep">Sheep</option>
                      <option value="Cattle">Cattle</option>
                      <option value="Buffalo">Buffalo</option>
                      <option value="Chicken">Chicken</option>
                      <option value="Rabbit">Rabbit</option>
                      <option value="Horse">Horse</option>
                      <option value="Dog">Dog</option>
                      <option value="Quail">Quail</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Breed / Type</label>
                    <input
                      name="breed_name"
                      type="text"
                      placeholder="e.g., Gulabi, Beetal, Desi"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Sex</label>
                    <select name="sex" className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition">
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Castrated">Castrated (Khassi)</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            <hr className="border-slate-100" />

            {/* Section 3: Ownership (Financial Terms Admin Only) */}
            <div>
              <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">
                {isAdmin ? '3. Ownership & Financial Terms' : '3. Ownership'}
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Ownership Structure</label>
                  <div className="grid grid-cols-2 gap-4">
                    <label className="relative flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer hover:bg-slate-100 transition">
                      <input type="radio" name="ownership" value="Self" defaultChecked className="accent-green-600 h-4 w-4" />
                      <span className="text-sm font-medium text-slate-800">Self (Farm Owned)</span>
                    </label>
                    <label className="relative flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer hover:bg-slate-100 transition">
                      <input type="radio" name="ownership" value="Client" className="accent-purple-600 h-4 w-4" />
                      <span className="text-sm font-medium text-slate-800">Palai (Client Owned)</span>
                    </label>
                  </div>
                </div>

                {/* Client Name & Phone - Visible ONLY when Palai is selected */}
                <div id="palai-section" className="pt-2 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">Client Name <span className="text-red-500">*</span></label>
                      <input
                        name="client_name"
                        type="text"
                        placeholder="Enter client name..."
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">Client Phone</label>
                      <input
                        name="client_phone"
                        type="tel"
                        placeholder="03XX-XXXXXXX"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                      />
                    </div>
                    {isAdmin && (
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1.5">Monthly Boarding Rate (PKR)</label>
                        <input
                          name="monthly_boarding_rate"
                          type="number"
                          step="0.01"
                          placeholder="0.00"
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {isAdmin && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">Cost Basis / Purchase Price (PKR)</label>
                      <input
                        name="cost_basis"
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <hr className="border-slate-100" />

            {/* Section 4: Timeline & Status */}
            <div>
              <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">4. Timeline & Status</h2>
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Onboarding Date <span className="text-red-500">*</span></label>
                    <input
                      name="acquisition_date"
                      type="date"
                      required
                      defaultValue={new Date().toISOString().split('T')[0]}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Initial Status</label>
                    <select name="status" className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition">
                      <option value="Active">Active</option>
                      <option value="Sold">Sold</option>
                      <option value="Deceased">Deceased</option>
                      <option value="Returned">Returned</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Date of Birth (Approx)</label>
                  <input
                    name="dob"
                    type="date"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-green-600 transition"
                  />
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <Link
                href="/animals"
                className="px-5 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-medium hover:bg-slate-50 transition text-sm"
              >
                Cancel
              </Link>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-green-600 text-white font-medium hover:bg-green-700 shadow-sm transition text-sm"
              >
                Save Animal Record
              </button>
            </div>

          </form>
        </div>
      </div>

      {/* Client Script for Palai Toggle + Live Photo Preview */}
      <script dangerouslySetInnerHTML={{ __html: `
        document.addEventListener('change', function(e) {
          if (e.target.name === 'ownership') {
            const palaiSection = document.getElementById('palai-section');
            if (palaiSection) {
              palaiSection.style.display = e.target.value === 'Client' ? 'block' : 'none';
            }
          }
          if (e.target.id === 'photo-input' && e.target.files && e.target.files[0]) {
            const reader = new FileReader();
            reader.onload = function(ev) {
              const img = document.getElementById('photo-preview');
              const placeholder = document.getElementById('photo-placeholder');
              if (img && placeholder) {
                img.src = ev.target.result;
                img.classList.remove('hidden');
                placeholder.classList.add('hidden');
              }
            };
            reader.readAsDataURL(e.target.files[0]);
          }
        });
      ` }} />
    </div>
  )
}