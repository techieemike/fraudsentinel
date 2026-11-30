import unittest
from unittest.mock import patch
import numpy as np

from enterprise_model import DIRECTORY, dataset, forward
from enterprise_server import Engine


class ModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine=Engine()

    def payload(self):
        return {'amount':'1500.00','timestamp':'2026-11-22T01:00:00Z','currency':'NGN','graph':{'merchant':['100','1500'],'accountId':['1200'],'deviceId':['1400'],'networkId':['1100']}}

    def test_weights_and_actual_tree_attributions(self):
        result=self.engine.score(self.payload())
        self.assertAlmostEqual(sum(result['ensembleWeights'].values()),1)
        self.assertTrue(all(value>=0 for value in result['ensembleWeights'].values()))
        self.assertEqual(result['explanationEvidence']['status'],'AVAILABLE')
        self.assertEqual(result['explanationEvidence']['models']['lightgbm']['method'],'native TreeSHAP')
        self.assertEqual(result['explanationEvidence']['graph']['relations']['merchant']['priorTransactionCount'],2)
        self.assertGreaterEqual(result['score'],0);self.assertLessEqual(result['score'],100)

    def test_cold_start_never_invents_graph_support(self):
        payload=self.payload();payload['graph']={}
        result=self.engine.score(payload)
        self.assertIsNone(result['graphProbability'])
        self.assertIsNone(result['modelProbabilities']['graphsage'])
        self.assertIsNone(result['modelInferenceMs']['graphsage'])
        self.assertEqual(result['ensembleWeights']['graphsage'],0)
        self.assertEqual(result['fallbackReason'],'NO_PRIOR_RELATIONSHIPS')
        self.assertEqual(result['explanationEvidence']['graph']['relations'],{})

    def test_mean_aggregation_is_neighbor_order_invariant(self):
        payload=self.payload();first=self.engine.score(payload)
        payload['graph']['merchant'].reverse();second=self.engine.score(payload)
        self.assertAlmostEqual(first['score'],second['score'])

    def test_labels_and_scenarios_do_not_enter_scoring(self):
        payload=self.payload();first=self.engine.score(payload)
        payload.update(syntheticGroundTruthFraud=True,scenario='CRITICAL')
        self.assertEqual(first['score'],self.engine.score(payload)['score'])

    def test_explanation_failure_preserves_actual_score(self):
        payload=self.payload();expected=self.engine.score(payload)['score']
        with patch.object(self.engine,'explain',side_effect=RuntimeError('attribution failed')):
            result=self.engine.score(payload)
        self.assertEqual(result['score'],expected)
        self.assertEqual(result['explanationEvidence']['status'],'UNAVAILABLE')

    def test_invalid_inputs_rejected(self):
        for amount in [True,'NaN','Infinity','0','-1']:
            with self.subTest(amount=amount),self.assertRaises(ValueError):
                self.engine.score({**self.payload(),'amount':amount})
        with self.assertRaises(ValueError):self.engine.score({**self.payload(),'graph':{'unknown':['1']}})
        with self.assertRaises(ValueError):self.engine.score({**self.payload(),'graph':{'merchant':['1']*6}})
        with self.assertRaises(ValueError):self.engine.score({**self.payload(),'timestamp':'2026-11-22T01:00:00'})

    def test_split_entity_namespaces_and_chronology(self):
        splits=self.engine.manifest['datasetSplits']
        self.assertEqual(len({s['entity_namespace'] for s in splits}),4)
        self.assertTrue(all(a['last_timestamp']<b['first_timestamp'] for a,b in zip(splits,splits[1:])))
        first=dataset(118,30,5);second=dataset(118,30,5)
        self.assertEqual(first[3]['data_sha256'],second[3]['data_sha256'])

    def test_graph_uses_trained_node_message_parameters(self):
        root,neighbors=self.engine.inputs(self.payload())
        actual=forward(self.engine.sage,root,neighbors)
        changed=[p.copy() for p in self.engine.sage];changed[0]*=0
        self.assertFalse(np.allclose(actual,forward(changed,root,neighbors)))


if __name__=='__main__':unittest.main()
