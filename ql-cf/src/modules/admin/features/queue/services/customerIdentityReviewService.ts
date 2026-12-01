import { apiRequest } from "@/shared/lib/apiClient";

export interface CustomerIdentityReviewEntry {
  id: string;
  ticket_number: number;
  customer_name: string;
  contact_number: string | null;
  customer_account_id: string | null;
  created_at: string;
  status: string;
}

export interface CustomerIdentityReview {
  id: string;
  created_at: string;
  queue_entry: CustomerIdentityReviewEntry;
  candidate_entry: CustomerIdentityReviewEntry;
}

export async function fetchCustomerIdentityReviews() {
  const result = await apiRequest<{ reviews: CustomerIdentityReview[] }>(
    "/api/admin/workspace/customer-identity/reviews",
  );
  return result.reviews;
}

export async function reviewCustomerIdentityMatch(
  reviewId: string,
  action: "confirm" | "dismiss",
) {
  await apiRequest(`/api/admin/workspace/customer-identity/reviews/${reviewId}`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}
