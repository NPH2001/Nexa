import type { Landscape, LandscapeEdge, LandscapeNode } from './schema.js'

export function node(id: string, name = id, overrides: Partial<LandscapeNode> = {}): LandscapeNode {
  return { id, name, group: 'other', description: '', x: 0, y: 0, ...overrides }
}

export function edge(
  id: string,
  from: string,
  to: string,
  overrides: Partial<LandscapeEdge> = {},
): LandscapeEdge {
  return { id, from, to, protocol: '', description: '', ...overrides }
}

/** Mobile → Gateway → Core, và Core → Napas; luồng "Chuyển tiền" đi qua ba cạnh đầu. */
export function transferLandscape(): Landscape {
  return {
    nodes: [
      node('mb', 'Mobile Banking'),
      node('gw', 'API Gateway'),
      node('core', 'Core T24'),
      node('napas', 'Napas'),
    ],
    edges: [
      edge('e1', 'mb', 'gw', { protocol: 'REST' }),
      edge('e2', 'gw', 'core', { protocol: 'SOAP' }),
      edge('e3', 'core', 'napas', { protocol: 'ISO 8583' }),
    ],
    flows: [
      {
        id: 'f1',
        name: 'Chuyển tiền',
        description: '',
        steps: [
          { id: 's1', edgeId: 'e1', direction: 'request', message: 'POST /transfers' },
          { id: 's2', edgeId: 'e2', direction: 'request', message: 'debitAccount' },
          { id: 's3', edgeId: 'e2', direction: 'response', message: 'OK' },
        ],
      },
    ],
  }
}
