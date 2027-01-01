import unittest
from summary import html, summarize, window, host_intervals
from run import passed


class SummaryTests(unittest.TestCase):
    def test_intervals(self):
        a = [(0,1,125000), (1,2,250000)]
        b = [(1,2,250000), (2,3,100)]
        self.assertEqual(window(a,b), (1,4))
        self.assertEqual(window(a,[(.1,1.1,200)]), (1,None))
        self.assertEqual(window(a,[(2,3,50)]), (0,None))
        self.assertEqual(window(a,[(0,2,None)]), (2,None))
        self.assertEqual(window(a,[]), (None,None))
        self.assertEqual(window(a,[(0,.5,100),(1,2,100)]), (2,None))

    @staticmethod
    def client(name, port, phase='complete'):
        events = [(1,dict(event='start',data={'test_start':dict(protocol='TCP',reverse=0)})),
                  (2,dict(event='interval',data={'sum':dict(omitted=True)})),
                  (3,dict(event='interval',data={'sum':dict(seconds=1,start=0,end=1,bytes=125000,sender=False)})),
                  (3.1,dict(event='end',data={'sum_received':dict(bytes=125000)}))]
        record = dict(id=name, phase=phase, spec=dict(port=port,address='10.0.2.2',protocol='tcp'),
                      results=[dict(direction='upload',run=1,bytes=125000,mbps=1,seconds=1)])
        return port, record, events

    def test_match_id_and_drop_partial(self):
        a = self.client('1',5201)
        b = self.client('2',5202)
        result = summarize('id','tcp',dict(A=a,B=b))
        self.assertEqual(result['overlap']['upload'],dict(estimatedSeconds=1,receiverMbps=2))
        self.assertIsNone(result['overlap']['download']['receiverMbps'])
        self.assertFalse(passed(result,None,0))
        self.assertEqual(len(host_intervals(a[2])['upload']['rows']),1)
        a[1]['phase']='cancelled'
        summary = summarize('<bad>','tcp',dict(A=a,B=b))
        self.assertFalse(passed(summary,'cancel-a',8))  # B only reported one direction
        summary['clients']['B']['receiverMbps']['download']=1
        self.assertTrue(passed(summary,'cancel-a',8))
        self.assertEqual(summary['clients']['B']['receiverMbps']['upload'],1)
        self.assertEqual(summary['overlap']['upload'],dict(estimatedSeconds=None,receiverMbps=None))
        self.assertIn('&lt;bad&gt;',html([summary]))
        with self.assertRaises(ValueError):
            summarize('id','tcp',dict(A=a,B=a))
        b[1]['spec']['port']=9999
        with self.assertRaises(ValueError):
            summarize('id','tcp',dict(A=a,B=b))

    def test_missing_and_changed_path(self):
        a=self.client('1',5201)
        a[1]['pathChanged']=True
        result=summarize('id','tcp',dict(A=a,B=(5202,None,[])))
        self.assertEqual(result['clients']['A']['phase'],'path-changed')
        self.assertEqual(result['clients']['B']['phase'],'missing')
        self.assertFalse(passed(result,None,8))


if __name__ == '__main__':
    unittest.main()
