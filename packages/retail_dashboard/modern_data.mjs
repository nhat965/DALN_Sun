import { readScenarioDetail } from '../../frontend/scenario-detail.mjs';
import { buildStoreDisplayGeometry } from './r14_store_geometry.mjs';
import { buildRetailCommandData } from './retail_command_data.mjs';
import { compareStoreCheckout, readCheckoutOptions, StoreCheckoutInputError } from './store_checkout.mjs';
import { buildConnectedScenario, ConnectedScenarioInputError } from './store_connected_scenarios.mjs';
import { buildStoreContext } from './store_context.mjs';
import { buildUnifiedStoreFixture, checkoutHandoffSource } from './store_fixture.mjs';
import { buildSyntheticOperationalBundle } from './evidence_state_engine.mjs';

const json = value => ['application/json; charset=utf-8', Buffer.from(JSON.stringify(value))];

export function buildModernData(fixture = buildUnifiedStoreFixture()) {
  const context = buildStoreContext(fixture);
  const checkoutSource = checkoutHandoffSource(fixture);
  const command = buildRetailCommandData(fixture, context);
  const assets = new Map([
    ['/store/context.json', json(context)],
    ['/store/command.json', json(command)],
    ['/store/display-geometry.json', json(buildStoreDisplayGeometry(fixture))],
    ['/store/spatial-view.json', json({
      schemaVersion: 1, scope: context.scope, unit: 'metre', source: 'SIMULATED_ROUTE_WAYPOINTS',
      paths: fixture.journeys.map(journey => journey.points),
    })],
  ]);

  const queries = new Map([
    ['/store/scenario.json', {
      limit: 150, InputError: ConnectedScenarioInputError,
      unavailable: 'Chưa đủ dữ liệu cùng cửa hàng cho phương án này.',
      read: query => buildConnectedScenario(fixture, new URLSearchParams(query)),
    }],
    ['/store/checkout.json', {
      limit: 80, InputError: StoreCheckoutInputError,
      unavailable: 'Chưa đủ dữ liệu cùng cửa hàng để tính phương án quầy.',
      read: query => compareStoreCheckout(context.scope, checkoutSource, readCheckoutOptions(new URLSearchParams(query))),
    }],
    ['/app/api/scenario-detail.json', {
      limit: 150, InputError: ConnectedScenarioInputError,
      unavailable: 'Chi tiết mô phỏng chưa khả dụng.',
      read: query => readScenarioDetail(fixture, query),
    }],
    ['/store/evidence-state.json', {
      limit: 32, InputError: ConnectedScenarioInputError,
      unavailable: 'Trạng thái bằng chứng mô phỏng chưa khả dụng.',
      read: query => {
        const params = new URLSearchParams(query);
        for (const [key, value] of params) {
          if (!['conflict', 'stale'].includes(key) || params.getAll(key).length !== 1 || !['0', '1'].includes(value)) {
            throw new ConnectedScenarioInputError('Tham số mô phỏng không hợp lệ.');
          }
        }
        const flag = key => params.get(key) === '1';
        return buildSyntheticOperationalBundle({ conflict: flag('conflict'), stale: flag('stale') }, { fixture, context, command });
      },
    }],
  ]);

  function handleQuery(pathname, rawQuery = '') {
    const route = queries.get(pathname);
    if (!route) return null;
    try {
      if (rawQuery.length > route.limit) throw new route.InputError('Tham số vượt quá giới hạn.');
      return { status: 200, body: route.read(rawQuery) };
    } catch (error) {
      const invalid = error instanceof route.InputError;
      return { status: invalid ? 400 : 500, body: {
        status: invalid ? 'INVALID_INPUT' : 'UNAVAILABLE',
        message: invalid ? error.message : route.unavailable,
      } };
    }
  }

  return { assets, handleQuery };
}
