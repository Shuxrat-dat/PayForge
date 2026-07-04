import { paginated, paginationQuery, toSkipTake } from '@/shared/pagination';

describe('paginationQuery', () => {
  it('applies defaults', () => {
    expect(paginationQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('coerces string query values', () => {
    expect(paginationQuery.parse({ page: '3', pageSize: '50' })).toEqual({ page: 3, pageSize: 50 });
  });

  it('caps the page size', () => {
    expect(() => paginationQuery.parse({ pageSize: 1000 })).toThrow();
  });
});

describe('toSkipTake', () => {
  it('translates page params to prisma skip/take', () => {
    expect(toSkipTake({ page: 1, pageSize: 20 })).toEqual({ skip: 0, take: 20 });
    expect(toSkipTake({ page: 4, pageSize: 25 })).toEqual({ skip: 75, take: 25 });
  });
});

describe('paginated', () => {
  it('computes total pages', () => {
    const result = paginated([1, 2], 41, { page: 2, pageSize: 20 });
    expect(result.pagination).toEqual({ page: 2, pageSize: 20, total: 41, totalPages: 3 });
  });

  it('reports at least one page for empty results', () => {
    expect(paginated([], 0, { page: 1, pageSize: 20 }).pagination.totalPages).toBe(1);
  });
});
