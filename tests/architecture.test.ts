import { describe, expect, it } from 'vitest';
// @ts-expect-error checker is an executable JavaScript module
import { boundaryViolation, checkBoundaries } from '../scripts/check-boundaries.mjs';

describe('Clean Architecture boundaries', () => {
  it('rejects framework imports in Domain and storage access from Presentation', () => {
    expect(boundaryViolation('packages/domain/src/entity.ts', 'react-native')).toBeTruthy();
    expect(boundaryViolation('packages/domain/src/entity.ts', '../../../contracts/src/index')).toBeTruthy();
    expect(boundaryViolation('apps/mobile/src/presentation/screen.tsx', '../data/local/catalogStore')).toBeTruthy();
    expect(boundaryViolation('apps/mobile/src/presentation/screen.tsx', 'expo-sqlite')).toBeTruthy();
    expect(boundaryViolation('apps/mobile/src/presentation/screen.tsx', '@movie/domain')).toBeNull();
    expect(boundaryViolation('apps/mobile/src/presentation/screen.tsx', '@movie/api-client', true)).toBeNull();
    expect(boundaryViolation('apps/mobile/src/presentation/screen.tsx', '@movie/api-client')).toBeTruthy();
  });
  it('checks the actual source tree', async () => { expect(await checkBoundaries()).toEqual([]); });
});
