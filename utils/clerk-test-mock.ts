/** Minimal Clerk auth session shape used by server-action tests. */
export type MockClerkSession = {
	userId: string | null;
	orgId?: string | null;
	orgRole?: string | null;
};

/** Mutable state backing the shared `@clerk/nextjs/server` test mock. */
export const clerkMockState = {
	session: { userId: null, orgId: null, orgRole: null } as MockClerkSession,
	membership: undefined as MockClerkSession | null | undefined,
	metadata: {} as Record<string, unknown>,
	writes: [] as { orgId: string; privateMetadata: Record<string, unknown> }[],
	failing: false,
	disallowLookups: false,
};

/**
 * Resets the shared Clerk mock state before each test so test files never collide on `mock.module`.
 * @param overrides Partial state overrides for the upcoming test.
 */
export function resetClerkMock(overrides: Partial<typeof clerkMockState> = {}) {
	clerkMockState.session = overrides.session ?? { userId: null, orgId: null, orgRole: null };
	clerkMockState.membership = overrides.membership;
	clerkMockState.metadata = overrides.metadata ?? {};
	clerkMockState.writes = overrides.writes ?? [];
	clerkMockState.failing = overrides.failing ?? false;
	clerkMockState.disallowLookups = overrides.disallowLookups ?? false;
}

/**
 * Builds the `@clerk/nextjs/server` module mock backed by `clerkMockState`.
 * @returns Mock exports for `auth`, `currentUser`, and `clerkClient`.
 */
export function createClerkServerMock() {
	return {
		auth: async () => clerkMockState.session,
		currentUser: async () => {
			if (clerkMockState.disallowLookups) {
				throw new Error("Unexpected Clerk account lookup");
			}
			return { fullName: "Ada Lovelace", username: null, primaryEmailAddress: null };
		},
		clerkClient: async () => {
			if (clerkMockState.disallowLookups) {
				throw new Error("Unexpected Clerk account lookup");
			}
			return {
				organizations: {
					getOrganizationMembershipList: async ({ organizationId, userId }: { organizationId: string; userId: string[] }) => {
						if (clerkMockState.failing) throw new Error("clerk down");
						const { session, membership } = clerkMockState;
						if (organizationId !== session.orgId || userId.length !== 1 || userId[0] !== session.userId) {
							throw new Error("Unexpected membership filter");
						}
						const member = membership === undefined ? session : membership;
						const data = member ? [{
							role: member.orgRole, organization: { id: member.orgId }, publicUserData: { userId: member.userId },
						}] : [];
						return { data, totalCount: data.length };
					},
					getOrganization: async ({ organizationId }: { organizationId: string }) => {
						if (clerkMockState.failing) throw new Error("clerk down");
						return { id: organizationId, name: "Lab", privateMetadata: clerkMockState.metadata };
					},
					updateOrganizationMetadata: async (orgId: string, params: { privateMetadata: Record<string, unknown> }) => {
						clerkMockState.writes.push({ orgId, privateMetadata: params.privateMetadata });
						clerkMockState.metadata = { ...clerkMockState.metadata, ...params.privateMetadata };
						return { id: orgId, name: "Lab", privateMetadata: clerkMockState.metadata };
					},
				},
			};
		},
	};
}
