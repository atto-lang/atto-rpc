// Candidate actor envelope host reference, not an authenticated transport.
package main

import (
 "bytes"
 "encoding/binary"
 "encoding/hex"
 "fmt"
 "errors"
)
const header=152
const maxPayload=65536
var marker=[]byte{'A','T','T','O',1,1,0,0}
type envelope struct { ids [13]uint64; digest [32]byte; payload []byte }
func preflight(b []byte)(int,error){
 if len(b)<header {return 0,errors.New("short header")}
 if !bytes.Equal(b[:8],marker)||binary.BigEndian.Uint32(b[148:152])!=0{return 0,errors.New("version or reserved")}
 n:=binary.BigEndian.Uint32(b[144:148]);if n>maxPayload{return 0,errors.New("limit")}
 for i:=0;i<13;i++ {if binary.BigEndian.Uint64(b[8+8*i:16+8*i])==0{return 0,errors.New("identity")}}
 return header+int(n),nil
}
func decode(b []byte)(envelope,error){
 var e envelope
 n,err:=preflight(b);if err!=nil{return e,err};if n!=len(b){return e,errors.New("length")}
 for i:=range e.ids {e.ids[i]=binary.BigEndian.Uint64(b[8+8*i:16+8*i])}
 copy(e.digest[:],b[112:144]);e.payload=append([]byte(nil),b[header:]...);return e,nil
}
func encode(e envelope)([]byte,error){
 if len(e.payload)>maxPayload{return nil,errors.New("limit")}
 for _,id:=range e.ids {if id==0{return nil,errors.New("identity")}}
 b:=make([]byte,header+len(e.payload));copy(b,marker)
 for i,id:=range e.ids {binary.BigEndian.PutUint64(b[8+8*i:16+8*i],id)}
 copy(b[112:144],e.digest[:]);binary.BigEndian.PutUint32(b[144:148],uint32(len(e.payload)));copy(b[header:],e.payload);return b,nil
}
func must(ok bool){if !ok{panic("contract failed")}}
func main(){
 var f envelope;for i:=range f.ids{f.ids[i]=uint64(i+1)};for i:=range f.digest{f.digest[i]=byte(i)};f.payload=[]byte{0,127,255}
 b,err:=encode(f);must(err==nil);positive,negative:=0,0
 for _,n:=range []int{0,1,3,255,256,65535,65536}{for _,id:=range []uint64{1,256,9007199254740993,^uint64(0)}{
  e:=f;e.ids[3]=id;e.payload=make([]byte,n);for i:=range e.payload{e.payload[i]=byte(i)}
  frame,err:=encode(e);must(err==nil);d,err:=decode(frame);must(err==nil&&d.ids==e.ids&&d.digest==e.digest&&bytes.Equal(d.payload,e.payload));again,err:=encode(d);must(err==nil&&bytes.Equal(frame,again));size,err:=preflight(frame[:header]);must(err==nil&&size==len(frame));positive++
 }}
 for n:=0;n<len(b);n++{_,err:=decode(b[:n]);must(err!=nil);negative++}
 for i:=0;i<13;i++{c:=bytes.Clone(b);binary.BigEndian.PutUint64(c[8+i*8:16+i*8],0);_,err:=decode(c);must(err!=nil);negative++;e:=f;e.ids[i]=0;_,err=encode(e);must(err!=nil);negative++}
 for _,i:=range []int{0,4,5,6,7,148,149,150,151}{c:=bytes.Clone(b);c[i]^=1;_,err:=decode(c);must(err!=nil);negative++}
 for _,n:=range []uint32{0,2,4,65537,^uint32(0)}{c:=bytes.Clone(b);binary.BigEndian.PutUint32(c[144:148],n);_,err:=decode(c);must(err!=nil);negative++}
 _,err=decode(append(bytes.Clone(b),0));must(err!=nil);negative++
 e:=f;e.payload=make([]byte,maxPayload+1);_,err=encode(e);must(err!=nil);negative++
 d,err:=decode(b);must(err==nil);gold:=hex.EncodeToString(b);b[header]=99;must(d.payload[0]==0);positive++
 must(positive==29&&negative==197);fmt.Printf("GOLDEN_HEX=%s\nGO_CODEC_PASS positive=%d negative=%d\n",gold,positive,negative)
}
