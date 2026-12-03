import { describe, expect, it } from 'vitest';
import {
  customDomainDisplayState,
  isReservedCustomDomainHostname,
  isValidCustomDomainHostname,
  normalizeCustomDomainHostname,
  normalizeCustomDomainMirrorHostname,
  normalizeCustomDomainMirrorStatus,
  parseCustomDomainInfo,
  parseCustomDomainMirror,
} from './custom-domain';

describe('normalizeCustomDomainHostname', () => {
  it('空白・大文字・ポート・末尾ドットを正規化する', () => {
    expect(normalizeCustomDomainHostname(' Example.COM ')).toBe('example.com');
    expect(normalizeCustomDomainHostname('example.com:8080')).toBe(
      'example.com',
    );
    expect(normalizeCustomDomainHostname('example.com.')).toBe('example.com');
    expect(normalizeCustomDomainHostname('rally.example.com')).toBe(
      'rally.example.com',
    );
  });
  it('空・null・undefined は null', () => {
    expect(normalizeCustomDomainHostname('')).toBeNull();
    expect(normalizeCustomDomainHostname('   ')).toBeNull();
    expect(normalizeCustomDomainHostname(null)).toBeNull();
    expect(normalizeCustomDomainHostname(undefined)).toBeNull();
  });
  it('IPv6 リテラルはブラケットを外す', () => {
    expect(normalizeCustomDomainHostname('[::1]:3000')).toBe('::1');
  });
});

describe('isValidCustomDomainHostname', () => {
  it('通常の FQDN を通す', () => {
    expect(isValidCustomDomainHostname('example.com')).toBe(true);
    expect(isValidCustomDomainHostname('rally.example.com')).toBe(true);
    expect(isValidCustomDomainHostname('a.b.c.example.co.jp')).toBe(true);
    expect(isValidCustomDomainHostname('my-rally2026.example.com')).toBe(true);
  });
  it('ドット無し・不正ラベル・長すぎを弾く', () => {
    expect(isValidCustomDomainHostname('localhost')).toBe(false);
    expect(isValidCustomDomainHostname('')).toBe(false);
    expect(isValidCustomDomainHostname('bad_host.com')).toBe(false);
    expect(isValidCustomDomainHostname('-bad.com')).toBe(false);
    expect(isValidCustomDomainHostname('bad-.com')).toBe(false);
    expect(isValidCustomDomainHostname('a..com')).toBe(false);
    expect(isValidCustomDomainHostname('exam ple.com')).toBe(false);
    expect(isValidCustomDomainHostname(`${'a'.repeat(250)}.com`)).toBe(false);
  });
});

describe('isReservedCustomDomainHostname', () => {
  it('本家ドメインとそのサブドメインは予約済み', () => {
    expect(isReservedCustomDomainHostname('push-taro.com')).toBe(true);
    expect(isReservedCustomDomainHostname('www.push-taro.com')).toBe(true);
    expect(isReservedCustomDomainHostname('rally.push-taro.com')).toBe(true);
  });
  it('既定ホスト（hosted.app / localhost 等）も予約済み', () => {
    expect(isReservedCustomDomainHostname('foo.hosted.app')).toBe(true);
    expect(isReservedCustomDomainHostname('localhost')).toBe(true);
  });
  it('一般のドメインは予約済みではない', () => {
    expect(isReservedCustomDomainHostname('example.com')).toBe(false);
    expect(isReservedCustomDomainHostname('push-taro.com.evil.com')).toBe(
      false,
    );
  });
});

describe('parseCustomDomainInfo', () => {
  it('本家の domain オブジェクトを解釈する', () => {
    const info = parseCustomDomainInfo({
      hostname: 'rally.example.com',
      product: 'stamprally',
      siteId: 'ev1',
      status: 'pending',
      ownerUid: 'uid1',
      apiStatus: {
        hostState: 'HOST_ACTIVE',
        ownershipState: 'OWNERSHIP_ACTIVE',
        certState: 'CERT_PENDING',
      },
      dnsRecords: [
        {
          domainName: 'rally.example.com',
          type: 'CNAME',
          rdata: 'target.example.net',
          requiredAction: 'ADD',
        },
        {
          domainName: 'rally.example.com',
          type: 'TXT',
          rdata: 'old-value',
          requiredAction: 'REMOVE',
        },
        { domainName: 123, type: 'A', rdata: 'x', requiredAction: 'ADD' },
      ],
      lastError: null,
      lastCheckedAt: '2026-12-02T00:00:00.000Z',
      verifiedAt: null,
    });
    expect(info).toEqual({
      hostname: 'rally.example.com',
      status: 'pending',
      apiStatus: {
        hostState: 'HOST_ACTIVE',
        ownershipState: 'OWNERSHIP_ACTIVE',
        certState: 'CERT_PENDING',
      },
      dnsRecords: [
        {
          domainName: 'rally.example.com',
          type: 'CNAME',
          rdata: 'target.example.net',
          requiredAction: 'ADD',
        },
        {
          domainName: 'rally.example.com',
          type: 'TXT',
          rdata: 'old-value',
          requiredAction: 'REMOVE',
        },
      ],
      lastError: null,
      lastCheckedAt: '2026-12-02T00:00:00.000Z',
      verifiedAt: null,
    });
  });
  it('欠けた項目は既定値に倒し、不正な形は null', () => {
    expect(
      parseCustomDomainInfo({ hostname: 'example.com', status: 'active' }),
    ).toEqual({
      hostname: 'example.com',
      status: 'active',
      apiStatus: null,
      dnsRecords: [],
      lastError: null,
      lastCheckedAt: null,
      verifiedAt: null,
    });
    expect(parseCustomDomainInfo(null)).toBeNull();
    expect(parseCustomDomainInfo('example.com')).toBeNull();
    expect(
      parseCustomDomainInfo({ hostname: 'example.com', status: 'weird' }),
    ).toBeNull();
    expect(parseCustomDomainInfo({ status: 'active' })).toBeNull();
  });
});

describe('customDomainDisplayState', () => {
  it('状態と DNS 案内・エラーから表示区分を決める', () => {
    expect(customDomainDisplayState(null)).toBe('none');
    expect(
      customDomainDisplayState({
        status: 'pending',
        dnsRecords: [],
        lastError: null,
      }),
    ).toBe('applying');
    expect(
      customDomainDisplayState({
        status: 'pending',
        dnsRecords: [
          { domainName: 'x', type: 'A', rdata: '1.2.3.4', requiredAction: 'ADD' },
        ],
        lastError: null,
      }),
    ).toBe('dns');
    expect(
      customDomainDisplayState({
        status: 'pending',
        dnsRecords: [],
        lastError: 'API エラー',
      }),
    ).toBe('error');
    expect(
      customDomainDisplayState({
        status: 'active',
        dnsRecords: [],
        lastError: '残っていたエラー',
      }),
    ).toBe('active');
    expect(
      customDomainDisplayState({
        status: 'disabled',
        dnsRecords: [],
        lastError: null,
      }),
    ).toBe('disabled');
  });
});

describe('ミラー項目の読み取り・正規化', () => {
  it('parseCustomDomainMirror は正規化して返す', () => {
    expect(
      parseCustomDomainMirror({
        customDomain: ' Rally.Example.com ',
        customDomainStatus: 'active',
      }),
    ).toEqual({
      customDomain: 'rally.example.com',
      customDomainStatus: 'active',
    });
    expect(parseCustomDomainMirror({})).toEqual({
      customDomain: null,
      customDomainStatus: null,
    });
    expect(
      parseCustomDomainMirror({
        customDomain: 'not a host',
        customDomainStatus: 'weird',
      }),
    ).toEqual({ customDomain: null, customDomainStatus: null });
  });
  it('normalizeCustomDomainMirrorHostname / Status', () => {
    expect(normalizeCustomDomainMirrorHostname('EXAMPLE.com')).toBe(
      'example.com',
    );
    expect(normalizeCustomDomainMirrorHostname(null)).toBeNull();
    expect(normalizeCustomDomainMirrorHostname(123)).toBeNull();
    expect(normalizeCustomDomainMirrorHostname('nodot')).toBeNull();
    expect(normalizeCustomDomainMirrorStatus('pending')).toBe('pending');
    expect(normalizeCustomDomainMirrorStatus('disabled')).toBe('disabled');
    expect(normalizeCustomDomainMirrorStatus('connected')).toBeNull();
    expect(normalizeCustomDomainMirrorStatus(null)).toBeNull();
  });
});
