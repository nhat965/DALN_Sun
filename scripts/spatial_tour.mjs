// Drive the real SmartStore application. No network fixtures, mock observations or DOM overlays.
import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function walkthrough({page,url,btn,label,select,draw,center,meta},{captures,output}){
  const record=Boolean(output);
  const el=selector=>page.locator(selector).first();
  const product=el('.st-product');
  const see=async locator=>{await locator.waitFor();await center(locator);await draw();};
  const choose=async(name,value)=>{await select(name).selectOption(value);await draw();};
  const opening=async name=>{await page.goto(url(name),{waitUntil:'networkidle'});await draw();};
  const hit=async l=>{
    await l.scrollIntoViewIfNeeded();
    const b=await l.boundingBox();
    if(b)await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:record?9:1});
    await l.click();await draw();
  };
  const click=async name=>hit(btn(name));
  const marks=[];
  const start=performance.now();
  async function scene(title,caption,selector,shot,ms=3100){
    if(selector)await see(typeof selector==='string'?el(selector):selector);
    await page.evaluate(()=>document.fonts.ready);
    await draw();
    const t=Math.round(performance.now()-start);
    console.log(marks.length+1,t,title);
    marks.push({title,caption,time:t,shot});
    if(record){
      // Read time is part of the actual take. Frames are encoded by Playwright.
      await page.waitForTimeout(500);
      if(shot)await page.screenshot({path:join(output,shot+'.png')});
      await page.waitForTimeout(ms-500);
    }
  }
  await opening('shopmap');
  await el('.st-display image').waitFor();
  await scene('01   ShopMap  |  Site03','Mặt tủ được khớp từ ba góc với mốc đánh dấu thủ công. Tỷ lệ còn tương đối.','.st-display canvas','01-site03',4000);
  await choose('Ô mặt tủ','bay-4-band-2');
  await click('C4');
  await label('Đường tham chiếu').check();await draw();
  await scene('01   Đối chiếu mặt tủ','Xem ô đã chọn ở C4. Nét đứt là các đường dùng để khớp. Chưa biết số hàng bên trong.','.st-display canvas','02-projection');
  await click('2D');await btn('Chọn góc C5').press('Enter');
  assert.equal(await select('Ô mặt tủ').inputValue(),'bay-4-band-2');
  await scene('01   Bằng chứng mặt sàn','Màu nâu đánh dấu vùng mâu thuẫn. Nền chưa có hỗ trợ không được coi là lối đi.','.st-display .st-visual','03-floor');
  await choose('Mốc đối chiếu','rug');
  await scene('01   Sai lệch trên ảnh','Ba mốc trên thảm không tham gia khớp tủ. Đơn vị sai lệch là pixel.',select('Mốc đối chiếu'),null);
  await click('Mở bộ ảnh đã xử lý');
  const input=el('input[type=file]');
  await input.setInputFiles(captures);
  await btn('Ảnh C2_f0045').press('Enter');
  await scene('01   Kiểm tra bộ ảnh','Gói sáu ảnh Site03 được đọc cục bộ. Các cạnh của đồ thị cho biết ảnh nào có điểm chung.',btn('Ảnh C2_f0045'),'04-capture');
  await opening('motion');
  await el('.st-motion-frames').waitFor();
  await scene('01   Camera di chuyển','Một đoạn quay ở Tokyo, 20 khung chọn trước. Các điểm tạo thành bản dựng thưa, chưa có bản đo sàn.','.st-visual','05-motion');
  await click('Kiểm tra mặt kệ');
  await el('.st-rail-grid').waitFor();
  await click('Nhìn gần vùng kệ');
  await scene('01   Mặt kệ thử nghiệm','Các điểm gần mặt phẳng giúp kiểm tra vùng đã đánh dấu. Kết quả chỉ dùng để xem.','.st-visual',null);
  await choose('Đoạn quay','later-check');
  await page.locator('.st-visual').first().waitFor({state:'hidden'});
  await page.waitForLoadState('networkidle');
  await scene('01   Đoạn chưa dựng được','Ở đoạn kiểm tra riêng, thuật toán chưa ghép được tư thế ổn định. Không điền thêm hình học.',select('Đoạn quay'),'06-limit');
  await click('Bản sao số R12');
  await product.waitFor();
  const original=await el('.st-root').getAttribute('data-snapshot');
  await scene('02   Bản sao số R12','R12 là kịch bản tổng hợp. Mỗi dấu trên bản đồ gắn với một vị trí trong phiên R12.','.st-map','07-r12');
  await click('3D');
  await scene('02   Kệ trong không gian 3D','Chuyển từ mặt bằng sang 3D vẫn giữ kệ và sản phẩm đang xem.','canvas.sc-webgl','08-r12-3d');
  const canvas=el('canvas.sc-webgl');
  const box=await canvas.boundingBox();
  await page.mouse.move(box.x+box.width*.33,box.y+box.height*.6);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.56,box.y+box.height*.52,{steps:record?65:7});
  await page.mouse.up();
  await hit(el('[data-marker="specialty-shelf"]'));await product.waitFor();
  assert.equal(await select('Kệ').inputValue(),'specialty-shelf');
  assert.match(await product.innerText(),/Chưa có quan sát/);
  await scene('02   Chọn trực tiếp trên kệ','Gạo ở kệ đặc sản chưa có quan sát. Không thể suy ra kệ trống.',canvas,null);
  await click('2D'); await label('Vùng camera').check();
  await choose('Lớp hiển thị','camera');await hit(el('.st-camera-choices button:nth-child(2)'));
  await scene('03   Camera mô phỏng','CAM 2 có các mốc khớp và mốc kiểm riêng. Tâm mặt kệ được chiếu theo chiều cao của nó.','.st-map','09-camera');
  await click('Ảnh AgriShelf');await el('.iv-count-review').waitFor();
  await label('Hiện nhãn').uncheck();
  await scene('04   Ảnh AgriShelf','Ảnh công khai và chú thích chỉ có tọa độ ảnh. Không ghép với sổ R12.',el('canvas[role=img]'),'10-agrishelf');
  await label('Hiện nhãn').check();
  await choose('Thiết bị','Smartphone');
  await el('.iv-count-review').waitFor();await draw();
  await scene('04   Chú thích của bộ dữ liệu','Mỗi dấu biểu diễn một điểm được chú thích. Không có nhãn xác nhận kệ trống.',el('canvas[role=img]'),'11-points');
  await scene('04   Ước lượng từ ảnh gốc','So sánh dự báo ngoại tuyến với số điểm. Đổi thiết bị có thể làm sai số tăng mạnh.','.iv-count-review','12-count');
  await opening('twin'); await product.waitFor();
  assert.equal(await el('.st-root').getAttribute('data-snapshot'),original);
  assert.match(await product.innerText(),/20/);
  assert.equal(await product.locator('.st-place').count(),3);
  await scene('05   Một mâu thuẫn cần kiểm tra','Ngày 02/12, sổ R12 còn 20 đơn vị gạo. Tín hiệu tại kệ thiết yếu báo trống.','.st-advice','13-conflict');
  await click('Bằng chứng');
  await scene('05   Nguồn quyết định','Kiểm tra nguồn, phiên bản vị trí và ngày ghi nhận trước khi giao việc.',product,'14-evidence');
  await click('Xử lý');await hit(el('.st-work-summary summary'));
  await scene('06   Một SKU tại ba kệ','Số dư 20 chỉ tính một lần ở cấp cửa hàng. Tồn riêng từng kệ vẫn chưa biết.',el('.st-work-summary'),'15-placements');
  await scene('06   Hàng đợi','Việc kiểm tra còn mở gắn với quyết định ban đầu. Tín hiệu mới không tự đóng việc.','.st-work-list','16-queue');
  await hit(el('.st-work-list button'));await product.waitFor();
  await click('Ngày sau');await product.waitFor();
  assert.match(await product.innerText(),/mất tín hiệu/i);
  await scene('07   Phát lại khi camera mất tín hiệu','Tại ngày 03/12, giữ dấu vết lần quan sát trước. Mất hình không đồng nghĩa hết hàng.','.st-time','17-offline');
  await click('Ngày trước');await product.waitFor();
  assert.equal(await el('.st-root').getAttribute('data-snapshot'),original);
  await choose('Ngày xem','7');await product.waitFor();await scene('07   Dữ liệu đến trễ','Ngày 08/12 chỉ thấy thông tin đã biết tại thời điểm xem.','.st-time',null,2600);
  await label('Hậu kiểm').check();await btn('Thoát hậu kiểm').waitFor();await product.waitFor();
  assert.match(await product.innerText(),/Kệ được báo trống/);
  await scene('07   Hậu kiểm do người xem bật','Bổ sung tín hiệu đến ngày 09/12 để giải thích thay đổi. Bản phát lại ban đầu được bảo toàn.','.st-time','18-review');
  await click('Thoát hậu kiểm');await choose('Ngày xem','1');await product.waitFor();await click('Thử bố trí');
  for(const [id,title,note,shot] of [
    ['S1','Di chuyển kệ','Đối chiếu đường đi và khả năng tiếp cận trên hai bản bố trí.','19-layout'],
    ['S4','Dời camera','So sánh phần sàn trong trường nhìn và phần bị che khi đổi camera.','20-coverage'],
    ['S7','Chặn một khu vực','Bản giả định làm một số kệ mất đường tiếp cận. Đây là phép tính hình học.','21-barrier'],
  ]){
    await choose('Kịch bản',id);
    await page.locator('.st-preview').last().getByRole('heading',{name:new RegExp('^'+id+' ·')}).waitFor();
    await click(id==='S4'?'Che khuất':'Tiếp cận');
    await scene('08   '+title,note,'.st-plans',shot);
  }
  await click('Về phát lại');await product.waitFor();
  assert.equal(await el('.st-root').getAttribute('data-snapshot'),original);
  await click('Lịch sử');
  await scene('09   Số dư theo ngày','Kiểm tra lịch sử của cùng SKU và cùng phiên tổng hợp R12.',product,null,2400);
  await click('Nhập hàng');await label('Nhu cầu/ngày').fill('4');await click('So sánh lịch giao');
  await product.getByText(/bán 4 đơn vị/).waitFor();
  await scene('09   Thử lịch giao','Nhu cầu do người xem giả định. Phương án này không tạo đơn hàng và không sửa sổ.',product,'22-supply');
  await click('Chuẩn bị pilot');
  await scene('10   Chuẩn bị pilot','Khai báo thông tin dự kiến và tải mẫu trống. Cần cấp quyền cùng dữ liệu một cửa hàng để kiểm chứng vật lý.',btn('Kiểm tra dữ liệu'),'23-pilot',4300);
  return {marks,duration:Math.round(performance.now()-start),meta};
}
