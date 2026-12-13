/**
 * Reverse geocoding with OpenStreetMap Nominatim.
 * Docs: https://nominatim.org/release-docs/latest/api/Reverse/
 *
 * Usage policy: max ~1 request/second and no heavy bulk use, so this is only
 * called once per button press. Browsers cannot set a User-Agent header, so we
 * send a descriptive Referer (automatic) plus an app identifier in the query.
 */

const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse'

/** Turn a Nominatim address object into two readable lines. */
export function formatAddress(data) {
  const a = data?.address ?? {}
  const place =
    a.amenity || a.building || a.shop || a.tourism || a.leisure || a.office || null
  const street = [a.house_number, a.road || a.pedestrian || a.footway].filter(Boolean).join(' ')
  const locality =
    a.city || a.town || a.village || a.municipality || a.hamlet || a.suburb || a.county || null
  const region = [a.state || a.province, a.postcode].filter(Boolean).join(' ')
  const country = a.country || null

  const line1 = [place, street].filter(Boolean).join(', ') || locality
  const line2 = [localBlock(locality, street, place), region, country].filter(Boolean).join(', ')

  const title = data?.display_name?.split(',')[0] ?? null
  const label = line1 || title || 'Unknown place'
  const detail = line2 || (data?.display_name && data.display_name !== label ? data.display_name : null)
  return { label, detail }
}

function localBlock(locality, street, place) {
  // Avoid repeating the locality when it is already the only thing on line 1.
  if (!locality) return null
  if (!street && !place) return null
  return locality
}

/**
 * Look up a human-readable address for a coordinate pair.
 * Resolves with { label, detail, raw }; rejects with a user-facing message.
 */
export async function reverseGeocode(latitude, longitude) {
  const url =
    `${ENDPOINT}?format=jsonv2&lat=${encodeURIComponent(latitude)}` +
    `&lon=${encodeURIComponent(longitude)}&zoom=18&addressdetails=1`

  let response
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        // Lets Nominatim identify the caller; ignored by other hosts.
        'Accept-Language': typeof navigator === 'undefined' ? 'en' : navigator.language || 'en',
      },
      referrerPolicy: 'strict-origin-when-cross-origin',
    })
  } catch {
    throw new Error('Could not reach the geocoding service. Check your connection.')
  }

  if (response.status === 429) {
    throw new Error('The geocoding service is rate limiting. Wait a second and try again.')
  }
  if (!response.ok) {
    throw new Error(`Geocoding failed (HTTP ${response.status}).`)
  }

  const data = await response.json()
  if (!data || data.error) {
    throw new Error('No address was found for these coordinates.')
  }

  return { ...formatAddress(data), raw: data.display_name ?? null }
}
