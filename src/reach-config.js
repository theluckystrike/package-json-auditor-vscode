'use strict';
module.exports = {
  prefix: 'zovoPkgview',
  triesKey: 'zovoPkgview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditSupplyChain', title: 'Audit npm supply-chain and scripts', command: 'zovoPkgview.auditSupplyChain' },
    { id: 'diffPackages', title: 'Compare two package.json files', command: 'zovoPkgview.diffPackages' },
    { id: 'exportDepReport', title: 'Export dependency and script report', command: 'zovoPkgview.exportDepReport' },
  ],
};
